"""A visit's fee paid in cash at the front desk, and everything taken in a day (ADR 0036).

    POST /appointments/{id}/payment/cash       {"attemptId": "<uuid4>"}  the desk took the money
    POST /appointments/{id}/payment/cash/undo  {"reason": "..."}         recorded by mistake
    GET  /payments/taken?from=&to=&clinic=     cash and mobile money, one line each

Cash is one more payment of the visit, kept beside its mobile ones and pointed
at in the same way. That is what keeps a visit from being paid twice: whichever
is recorded first is the one the other finds. The amount is the price the visit
was booked at, never the caller's. Who took it and when are written by the
server, and stay when it is undone.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from atria_spec.payment_sandbox import CASH_PATH, CASH_UNDO_PATH, TAKEN_INDEX

from atria.core import permissions
from atria.core.booking import instant, require_reason
from atria.core.errors import Conflict, Forbidden, Invalid, NotFound
from atria.core.permissions import Subject
from atria.core.principal import Principal
from atria.data import keys
from atria.data.booking import Booking
from atria.data.keys import Key
from atria.data.people import People
from atria.data.repository import Item, Repository
from atria.http import audit, requests, responses
from atria.services.payment_sandbox import appointment_payment as visits
from atria.services.payment_sandbox import handler as payments
from atria.services.payment_sandbox import unresolved

CASH = "CASH"
MOBILE_MONEY = "MOBILE_MONEY"
UNDONE = "UNDONE"
# The most days one reading of what was taken covers: a month to close the books on.
MAX_DAYS = 31


def now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def _said(amount: object, currency: object) -> str:
    return f"{int(str(amount))} {currency}"


def route(event: dict[str, Any], repo: Repository, principal: Principal) -> dict[str, Any]:
    main = Repository()
    if event.get("resource") == CASH_PATH:
        return _take(event, repo, main, principal)
    if event.get("resource") == CASH_UNDO_PATH:
        return _undo(event, repo, main, principal)
    return responses.ok(_taken(event, repo, main, principal))


def _visit(event: dict[str, Any], main: Repository, principal: Principal) -> Item:
    """The visit, if the caller may take its fee. Nobody at the desk takes their own."""
    visit = main.get(keys.appointment(principal.tenant_id, requests.path_parameter(event, "id")))
    if visit is None:
        raise NotFound("no such appointment")
    subject = Subject(
        tenant_id=str(visit.get("tenantId", "")),
        patient_profile_id=visit.get("patientProfileId"),
        clinician_profile_id=visit.get("clinicianProfileId"),
        clinic_id=visit.get("clinicId"),
    )
    caller = permissions.effective_principal(principal, subject)
    permissions.require(caller, "payment.take_cash", subject)
    audit.about(str(visit.get("patientProfileId") or ""))
    return visit


def _take(
    event: dict[str, Any], repo: Repository, main: Repository, principal: Principal
) -> dict[str, Any]:
    visit = _visit(event, main, principal)
    appointment_id = str(visit["appointmentId"])
    attempt_id = visits._uuid4(requests.json_body(event).get("attemptId"))
    fee = visits.payable(visit, visits._fee(main, principal.tenant_id, visit))
    key = payments._payment_key(principal.tenant_id, f"{appointment_id}:{attempt_id}")
    pointer = visits._latest_key(principal.tenant_id, appointment_id)
    latest = repo.get(pointer, consistent=True)
    existing = repo.get(key, consistent=True)
    if existing is not None:
        # The same press sent twice, its first answer lost.
        if latest and latest["reference"] == key.pk and existing["status"] == visits.PAID:
            return responses.ok(_answer(main, principal, visit, existing, fee))
        raise Conflict("use a new attempt ID to record this payment")
    visits.nothing_else_pays(repo, latest, key)
    at = instant(now())
    row: Item = {
        "status": visits.PAID,
        "method": CASH,
        "version": 1,
        "amount": fee[0],
        "currency": fee[1],
        "attemptId": attempt_id,
        "tenantId": principal.tenant_id,
        "appointmentId": appointment_id,
        "startedAt": at,
        "takenAt": at,
        "takenBy": principal.staff_id or principal.person_id,
        "takenOf": principal.tenant_id,
    }
    to = {"reference": key.pk, "attemptId": attempt_id}
    # A prompt sent to the patient's phone in the same moment moves the same
    # pointer, so one of the two is refused.
    repo.change_together(
        creates=[(key, row)] + ([(pointer, to)] if latest is None else []),
        updates=[(pointer, to, ("reference", latest["reference"]))] if latest else [],
        conflict="this visit's payment changed; check it before trying again",
    )
    audit.changed("cash", None, _said(*fee))
    return responses.response(201, _answer(main, principal, visit, row, fee))


def _undo(
    event: dict[str, Any], repo: Repository, main: Repository, principal: Principal
) -> dict[str, Any]:
    """On the day it was taken, with a reason: after that the day's money has been counted."""
    visit = _visit(event, main, principal)
    appointment_id = str(visit["appointmentId"])
    reason = require_reason(
        str(requests.json_body(event).get("reason") or ""), by_staff=True, action="change"
    )
    pointer = repo.get(visits._latest_key(principal.tenant_id, appointment_id), consistent=True)
    key = Key(str(pointer["reference"]), "PAYMENT") if pointer else None
    row = repo.get(key, consistent=True) if key else None
    if key is None or row is None or row.get("method") != CASH or row["status"] != visits.PAID:
        raise Conflict("no cash is recorded for this visit", detail={"rule": "NOTHING_TO_UNDO"})
    zone = Booking(main).zone(principal.tenant_id)
    day = _parsed(row["takenAt"]).astimezone(zone).date()
    if day != now().astimezone(zone).date():
        raise Conflict(
            "that can only be undone on the day it was taken",
            detail={"rule": "UNDO_SAME_DAY", "date": day.isoformat()},
        )
    row = repo.update_existing(
        key,
        set_values={
            "status": UNDONE,
            "undoneAt": instant(now()),
            "undoneBy": principal.staff_id or principal.person_id,
            "undoneReason": reason,
        },
        expect=("status", visits.PAID),
        what="payment",
    )
    audit.changed("cash", _said(row["amount"], row["currency"]), None)
    fee = visits._fee(main, principal.tenant_id, visit)
    # A mobile payment that came after the cash was listed as a second one.
    # With the cash gone it is the one the visit was paid by.
    stands = unresolved.adopt(repo, principal.tenant_id, appointment_id)
    return responses.ok(_answer(main, principal, visit, stands or row, fee))


def _answer(
    main: Repository, principal: Principal, visit: Item, row: Item, fee: tuple[int, str] | None
) -> dict[str, Any]:
    view = visits._view(str(visit["appointmentId"]), row, fee)
    view["clinicId"] = visit.get("clinicId")
    return {**view, **by_whom(main, principal, row)}


def by_whom(main: Repository, principal: Principal, row: Item) -> dict[str, Any]:
    """Who took the cash, for staff. A patient is told only that it was paid."""
    if row.get("method") != CASH or not principal.is_staff or "takenBy" not in row:
        return {}
    staff_id = str(row["takenBy"])
    return {"takenBy": People(main).staff_names(principal.tenant_id, [staff_id]).get(staff_id)}


# ------------------------------------------------------------ what was taken
def _parsed(value: object) -> dt.datetime:
    return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))


def _days(event: dict[str, Any], today: dt.date) -> tuple[dt.date, dt.date]:
    def day(name: str, fallback: dt.date) -> dt.date:
        text = requests.query_parameter(event, name)
        if not text:
            return fallback
        try:
            return dt.date.fromisoformat(text)
        except ValueError:
            raise Invalid(f"{name} must be a date, such as 2026-12-26") from None

    first = day("from", today)
    last = day("to", first)
    if last < first:
        raise Invalid("the last day is before the first")
    if (last - first).days >= MAX_DAYS:
        raise Invalid(f"ask for {MAX_DAYS} days at most")
    return first, last


def standing(row: Item) -> str:
    """Whether the money is still the hospital's."""
    if row["status"] == UNDONE:
        return "UNDONE"
    if row.get("givenBack"):
        return "GIVEN_BACK"
    return "PAID_AGAIN" if row.get("unresolvedReason") == unresolved.PAID_AGAIN else "TAKEN"


def _taken(
    event: dict[str, Any], repo: Repository, main: Repository, principal: Principal
) -> dict[str, Any]:
    """Every fee taken between two of the hospital's days, newest first, with its totals."""
    scope = permissions.require(principal, "payment.read")
    data = Booking(main)
    zone = data.zone(principal.tenant_id)
    first, last = _days(event, now().astimezone(zone).date())
    clinic = requests.query_parameter(event, "clinic") or None
    if scope == "clinic":
        if clinic and clinic != principal.clinic_id:
            raise Forbidden("that unit is not yours")
        clinic = principal.clinic_id
    opens = dt.datetime.combine(first, dt.time.min, tzinfo=zone)
    closes = dt.datetime.combine(last + dt.timedelta(days=1), dt.time.min, tzinfo=zone)
    rows = repo.query_index(
        TAKEN_INDEX,
        "takenOf",
        principal.tenant_id,
        sort_attribute="takenAt",
        between=(instant(opens), instant(closes - dt.timedelta(seconds=1))),
        ascending=False,
    )
    where = {
        str(r["pk"]): keys.appointment(principal.tenant_id, str(r["appointmentId"])) for r in rows
    }
    found = main.get_many(list(dict.fromkeys(where.values())))
    mine: list[tuple[Item, Item]] = []
    for row in rows:
        at = where[str(row["pk"])]
        visit = found.get((at.pk, at.sk))
        if visit is not None and clinic in (None, visit.get("clinicId")):
            mine.append((row, visit))
    people = People(main)
    patients = people.patient_names(
        principal.tenant_id, [str(visit["patientProfileId"]) for _, visit in mine]
    )
    staff = people.staff_names(
        principal.tenant_id,
        [str(row[f]) for row, _ in mine for f in ("takenBy", "undoneBy") if row.get(f)],
    )
    listed = [
        {
            "paymentId": row["pk"],
            "method": row.get("method", MOBILE_MONEY),
            "standing": standing(row),
            "amountMinor": int(row["amount"]),
            "currency": row.get("currency", "XAF"),
            "takenAt": row["takenAt"],
            "takenBy": staff.get(str(row.get("takenBy"))),
            "payerPhone": row.get("payerPhone"),
            "undoneAt": row.get("undoneAt"),
            "undoneBy": staff.get(str(row.get("undoneBy"))),
            "undoneReason": row.get("undoneReason"),
            "visit": {
                "appointmentId": visit["appointmentId"],
                "reference": visit.get("reference"),
                "startAt": visit.get("startAt"),
                "clinicId": visit.get("clinicId"),
                "patientProfileId": visit.get("patientProfileId"),
            },
            "patient": patients[str(visit["patientProfileId"])],
        }
        for row, visit in mine
    ]
    return {
        "from": first.isoformat(),
        "to": last.isoformat(),
        "clinicId": clinic,
        "payments": listed,
        "totals": totals(listed),
    }


def totals(listed: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """What the hospital holds, by way of payment and currency, without what it gave back."""
    sums: dict[tuple[str, str], list[int]] = {}
    for p in listed:
        if p["standing"] in ("UNDONE", "GIVEN_BACK"):
            continue
        entry = sums.setdefault((p["currency"], p["method"]), [0, 0])
        entry[0] += 1
        entry[1] += p["amountMinor"]
    return [
        {"method": method, "currency": currency, "count": count, "amountMinor": amount}
        for (currency, method), (count, amount) in sorted(sums.items())
    ]
