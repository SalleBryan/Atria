"""Pay one appointment's fee by mobile money through Fapshi, and see whether it was paid.

    POST /appointments/{id}/payment  {"attemptId": "<uuid4>", "phone": "6XXXXXXXX"}
    GET  /appointments/{id}/payment  the latest attempt, its status refreshed

The patient (or the desk, for them) gives the number to pay from; Fapshi sends a
payment prompt to that phone (direct pay) and the payer approves it there. The
amount is never the caller's: it is the fee the visit was booked at
(atria.data.terms), so a consultation priced at 1,500 XAF is charged 1,500 XAF,
exactly what the booking page, the desk and the reminder say. A visit
with no fee band, or a free one, has nothing to pay; a cancelled visit cannot be
paid; a prompt still waiting on a phone is not sent twice.

Whoever may read the appointment may start a payment or see its status: the
patient, or the unit's staff at the desk, who confirm the amount was paid. This
reads the appointment and its fee from the main table and never writes it or the
fee ledger; attempts live in the payments table of their own (ADR 0023).
"""

from __future__ import annotations

import datetime as dt
from typing import Any
from uuid import UUID

from atria.core import permissions
from atria.core.errors import Conflict, Invalid, NotFound
from atria.core.permissions import Subject
from atria.core.principal import Principal
from atria.data import keys
from atria.data.keys import Key
from atria.data.repository import Item, Repository
from atria.data.terms import VisitTerms
from atria.http import audit, requests, responses
from atria.services.payment_sandbox import unresolved
from atria.services.payment_sandbox.fapshi import (
    Credentials,
    Fapshi,
    ProviderError,
    masked,
    mobile_number,
)
from atria.services.payment_sandbox.handler import (
    _given_up,
    _never_sent,
    _payment_key,
    _save,
    _status,
)

PAID = "SUCCESSFUL"
# An attempt still in these states may yet be paid: a new one would prompt twice.
WAITING = ("INITIATING", "CREATED", "PENDING", "INITIATION_UNKNOWN")
# Fapshi's smallest collection.
MINIMUM = 100


def _start(
    repo: Repository,
    key: Key,
    latest_key: Key,
    latest: Item | None,
    amount: int,
    phone: str,
    fields: Item,
    message: str,
    function_arn: str | None,
) -> tuple[Item, bool]:
    """Claim the visit and persist the attempt before sending a single prompt."""
    existing = repo.get(key, consistent=True)
    if existing is not None:
        if latest is not None and latest["reference"] == key.pk:
            return existing, False
        raise Conflict("use a new attempt ID to retry this payment")
    provider = Fapshi(Credentials.load())
    current = {"status": "INITIATING", "version": 1, "amount": amount, **fields}
    pointer = {"reference": key.pk, "attemptId": fields["attemptId"]}
    repo.change_together(
        creates=[(key, current)] + ([(latest_key, pointer)] if latest is None else []),
        updates=[(latest_key, pointer, ("reference", latest["reference"]))]
        if latest is not None
        else [],
        conflict="this visit's payment changed; check the status before trying again",
    )
    # Before the prompt goes, so no payment can be made that nobody would look into.
    unresolved.arrange(repo, key, function_arn=function_arn)
    try:
        trans_id = provider.direct_pay(key.pk, amount, phone, message)
    except ProviderError as exc:
        rejected = exc.provider_status in (400, 401, 403, 429)
        _save(
            repo,
            key,
            current,
            {"status": "INITIATION_REJECTED" if rejected else "INITIATION_UNKNOWN"},
        )
        raise
    return _save(repo, key, current, {"status": "PENDING", "transId": trans_id}), True


def _latest_key(tenant_id: str, appointment_id: str) -> Key:
    return Key(f"APPOINTMENT#{tenant_id}#{appointment_id}", "PAYMENT_LATEST")


def _uuid4(value: object) -> str:
    try:
        parsed = UUID(str(value))
    except ValueError:
        raise Invalid("use a new UUIDv4 attemptId for each checkout") from None
    if parsed.version != 4 or str(parsed) != value:
        raise Invalid("use a new UUIDv4 attemptId for each checkout")
    return str(value)


def _appointment(main: Repository, principal: Principal, appointment_id: str) -> Item:
    appointment = main.get(keys.appointment(principal.tenant_id, appointment_id))
    if appointment is None:
        raise NotFound("no such appointment")
    subject = Subject(
        tenant_id=str(appointment.get("tenantId", "")),
        patient_profile_id=appointment.get("patientProfileId"),
        clinician_profile_id=appointment.get("clinicianProfileId"),
        clinic_id=appointment.get("clinicId"),
    )
    caller = permissions.effective_principal(principal, subject)
    permissions.require(caller, "appointment.read", subject)
    return appointment


def _fee(main: Repository, tenant_id: str, appointment: Item) -> tuple[int, str] | None:
    found = VisitTerms(main, tenant_id).fee(appointment)
    return (found["amountMinor"], found["currency"]) if found else None


def payable(appointment: Item, fee: tuple[int, str] | None) -> tuple[int, str]:
    """The fee this visit owes, or why it owes none. One rule for every way of paying."""
    if str(appointment.get("state", "")).endswith("CANCELLED"):
        raise Conflict("a cancelled visit cannot be paid")
    if appointment.get("state") in ("DISRUPTED", "NO_SHOW") or fee is None or fee[0] <= 0:
        # The patient was told not to come, did not come, or the visit is free.
        raise Conflict("this visit has no fee to pay")
    return fee


def nothing_else_pays(repo: Repository, latest: Item | None, key: Key) -> None:
    """Refuse to take a fee that is paid, or that a prompt may yet be paid from."""
    if latest is None:
        return
    previous_key = Key(str(latest["reference"]), "PAYMENT")
    previous = repo.get(previous_key, consistent=True)
    if previous is None:
        return
    # Old hosted links can still be paid after failure until Fapshi expires them.
    hosted_failed = previous["status"] == "FAILED" and not previous.get("directPay")
    asked = previous["status"] in ("CREATED", "PENDING", "INITIATION_UNKNOWN")
    # One that never left is let go of; one that did, after all, is found.
    if hosted_failed or asked or _never_sent(previous) or _given_up(previous):
        previous = _status(repo, previous_key)
    if previous["status"] == PAID:
        raise Conflict("this visit is already paid", detail={"rule": "ALREADY_PAID"})
    if previous["status"] == "FAILED" and not previous.get("directPay"):
        raise Conflict("a previous payment link is still active; try again after it expires")
    waiting = previous["status"] in WAITING and not previous.get("closedAt")
    if waiting and latest["reference"] != key.pk:
        raise Conflict(
            "a payment prompt is already waiting on the phone", detail={"rule": "PROMPT_WAITING"}
        )


def _view(appointment_id: str, row: Item | None, fee: tuple[int, str] | None) -> dict[str, Any]:
    if row is None:
        return {
            "appointmentId": appointment_id,
            "status": "NONE",
            "paid": False,
            "amount": fee[0] if fee else None,
            "currency": fee[1] if fee else None,
        }
    # The desk found that no money was taken: the patient may pay again (ADR 0035).
    let_go = row.get("closedAt") and row["status"] in WAITING
    view: dict[str, Any] = {
        "appointmentId": appointment_id,
        "attemptId": row.get("attemptId"),
        "status": "EXPIRED" if let_go else row["status"],
        "paid": row["status"] == PAID,
        "amount": int(row["amount"]),
        "currency": row.get("currency", "XAF"),
    }
    for field in ("transId", "payerPhone", "startedAt", "method", "takenAt"):
        if field in row:
            view[field] = row[field]
    return view


def route(
    event: dict[str, Any], repo: Repository, principal: Principal, function_arn: str | None = None
) -> dict[str, Any]:
    """The appointment payment routes on the payments function."""
    main = Repository()
    appointment_id = requests.path_parameter(event, "id")
    appointment = _appointment(main, principal, appointment_id)
    audit.about(str(appointment.get("patientProfileId") or ""))
    fee = _fee(main, principal.tenant_id, appointment)
    latest_key = _latest_key(principal.tenant_id, appointment_id)
    latest = repo.get(latest_key, consistent=True)

    if str(event.get("httpMethod")).upper() == "GET":
        if latest is None:
            return responses.ok(_view(appointment_id, None, fee))
        row = _status(repo, Key(str(latest["reference"]), "PAYMENT"))
        # Imported here: taking cash builds on this module's rules.
        from atria.services.payment_sandbox import cash

        return responses.ok(
            {**_view(appointment_id, row, fee), **cash.by_whom(main, principal, row)}
        )

    body = requests.json_body(event)
    attempt_id = _uuid4(body.get("attemptId"))
    # The amount is the visit's fee, whatever the request says.
    phone = mobile_number(body.get("phone"))
    fee = payable(appointment, fee)
    if fee[0] < MINIMUM:
        raise Conflict(f"a fee under {MINIMUM} {fee[1]} cannot be paid by mobile money")
    key = _payment_key(principal.tenant_id, f"{appointment_id}:{attempt_id}")
    nothing_else_pays(repo, latest, key)
    row, created = _start(
        repo,
        key,
        latest_key,
        latest,
        fee[0],
        phone,
        {
            "attemptId": attempt_id,
            "directPay": True,
            "tenantId": principal.tenant_id,
            "appointmentId": appointment_id,
            "currency": fee[1],
            "payerPhone": masked(phone),
            "startedAt": dt.datetime.now(dt.UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        },
        f"Atria visit {appointment.get('reference') or appointment_id}",
        function_arn,
    )
    return responses.response(201 if created else 200, _view(appointment_id, row, fee))
