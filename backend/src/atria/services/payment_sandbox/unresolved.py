"""One check per payment, and the few payments no check could settle (ADR 0035).

Fapshi reports each payment through its webhook, once. Should that never
arrive, nobody would learn that the patient paid, so a payment is also looked
at by appointment, not by a round of everything: when it starts, one check is
scheduled for it. If the answer is in by then, the check reads one record and
stops. If not, it asks Fapshi and arranges the next, until the last of them
puts the payment on the staff's list.

    GET  /payments             the unresolved payments of the caller's unit
    POST /payments/{id}/check  ask Fapshi again, now
    POST /payments/{id}/close  {"note": "..."}  a person has sorted it out

A payment is on the list for as long as it carries `unresolvedOf`, the key of
a sparse index, so reading the list costs what is on it. Fapshi's answer takes
it off, whenever that comes. Closing one never marks it paid: only Fapshi's
word does that (ADR 0023). It lets the patient be asked again.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import os
from typing import Any

import boto3
from atria_spec.payment_sandbox import (
    CHECK_MINUTES_ENV,
    CHECK_ROLE_ENV,
    CHECK_SCHEDULES_ENV,
    PAYMENT_CHECK_PATH,
    PAYMENTS_PATH,
    REFERENCE_PREFIX,
    UNRESOLVED_INDEX,
)
from botocore.exceptions import ClientError

from atria.core import permissions
from atria.core.booking import instant
from atria.core.errors import Conflict, Invalid, NotFound
from atria.core.permissions import Subject
from atria.core.principal import Principal
from atria.core.reminders import at_expression
from atria.data import keys
from atria.data.keys import Key
from atria.data.people import People
from atria.data.repository import Item, Repository
from atria.http import audit, requests, responses
from atria.services.payment_sandbox import handler as payments
from atria.services.payment_sandbox.fapshi import ProviderError, SandboxUnavailableError

LOG = logging.getLogger(__name__)

PAID = "SUCCESSFUL"
# Why a payment is on the list: Fapshi never said what became of it, or it was
# paid after the patient had been asked again, so they may have paid twice.
UNANSWERED = "UNANSWERED"
PAID_AGAIN = "PAID_AGAIN"
LONGEST_NOTE = 300

_scheduler: Any = None


def scheduler() -> Any:
    global _scheduler
    if _scheduler is None:
        _scheduler = boto3.client("scheduler")
    return _scheduler


def now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def waits() -> list[dt.timedelta]:
    """How long to wait before each check, from the deployment's settings."""
    minutes = os.environ.get(CHECK_MINUTES_ENV, "")
    return [dt.timedelta(minutes=int(m)) for m in minutes.split(",") if m.strip()]


# --------------------------------------------------------------- the checks
def arrange(repo: Repository, key: Key, *, turn: int = 0, function_arn: str | None) -> None:
    """Schedule one payment's next check, or list it when there is none left."""
    left = waits()[turn:]
    if not left or not function_arn:
        put_on_the_list(repo, key)
        return
    digest = key.pk.removeprefix(REFERENCE_PREFIX)
    try:
        scheduler().create_schedule(
            # The same check asked for twice is one schedule.
            Name=f"payment-{digest[:40]}-{turn}",
            GroupName=os.environ[CHECK_SCHEDULES_ENV],
            ScheduleExpression=at_expression(now() + left[0]),
            ScheduleExpressionTimezone="UTC",
            FlexibleTimeWindow={"Mode": "OFF"},
            ActionAfterCompletion="DELETE",
            Target={
                "Arn": function_arn,
                "RoleArn": os.environ[CHECK_ROLE_ENV],
                "Input": json.dumps({"paymentCheck": key.pk, "turn": turn}),
            },
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConflictException":
            return
        # A payment nobody will look at again is one a person must know of.
        LOG.error("a payment check could not be scheduled (%s)", type(exc).__name__)
        put_on_the_list(repo, key)


def run(event: dict[str, Any], repo: Repository, function_arn: str | None) -> dict[str, Any]:
    """One scheduled check. A payment already settled costs one read and ends here."""
    key = Key(str(event["paymentCheck"]), "PAYMENT")
    row = repo.get(key, consistent=True)
    if row is None or payments._terminal(row):
        return {"settled": True}
    try:
        row = payments._status(repo, key)
    except (ProviderError, SandboxUnavailableError) as exc:
        LOG.warning("a payment check got no answer (%s)", type(exc).__name__)
    turn = int(event.get("turn", 0)) + 1
    # After the last check, one that Fapshi never heard of was never asked for:
    # no money can have moved, so nobody needs to look into it.
    if payments._terminal(row) or (payments._given_up(row) and turn >= len(waits())):
        return {"settled": True}
    arrange(repo, key, turn=turn, function_arn=function_arn)
    return {"settled": False}


# ----------------------------------------------------------------- the list
def put_on_the_list(repo: Repository, key: Key, reason: str = UNANSWERED) -> Item:
    row = repo.require(key, what="payment", consistent=True)
    if row.get("closedAt") and reason == UNANSWERED:
        return row
    return repo.update_existing(
        key,
        set_values={
            "unresolvedOf": row["tenantId"],
            "unresolvedAt": instant(now()),
            "unresolvedReason": reason,
        },
        what="payment",
    )


def settled(repo: Repository, key: Key, row: Item) -> Item:
    """What a final answer does: the payment leaves the list, and its visit counts as paid.

    A prompt the patient left unanswered can still be paid after another was
    sent. The visit then points at the one that was paid; if both were, the
    second is a person's to give back.
    """
    if not payments._terminal(row) or not row.get("tenantId"):
        return row
    if row["status"] == PAID:
        row = _taken(repo, key, row)
        if _paid_twice(repo, key, row):
            return put_on_the_list(repo, key, PAID_AGAIN)
    if row.get("unresolvedReason") == UNANSWERED:
        return _off_the_list(repo, key, {})
    return row


def _taken(repo: Repository, key: Key, row: Item) -> Item:
    """Money that came is on the list of what was taken, under the moment it was confirmed."""
    if row.get("takenOf"):
        return row
    return repo.update_existing(
        key,
        set_values={"takenOf": row["tenantId"], "takenAt": instant(now())},
        what="payment",
    )


def adopt(repo: Repository, tenant_id: str, appointment_id: str) -> Item | None:
    """Let a visit whose cash was undone be paid by the mobile payment that came second."""
    for row in repo.query_index(UNRESOLVED_INDEX, "unresolvedOf", tenant_id):
        second = row.get("unresolvedReason") == PAID_AGAIN
        if not second or row.get("appointmentId") != appointment_id:
            continue
        key = Key(str(row["pk"]), "PAYMENT")
        if not _paid_twice(repo, key, row):
            return _off_the_list(repo, key, {})
    return None


def _paid_twice(repo: Repository, key: Key, row: Item) -> bool:
    """Whether the visit was already paid by another; if not, this is the one it was paid by."""
    pointer = Key(f"APPOINTMENT#{row['tenantId']}#{row['appointmentId']}", "PAYMENT_LATEST")
    while True:
        latest = repo.get(pointer, consistent=True)
        if latest is None or latest["reference"] == key.pk:
            return False
        other = repo.get(Key(str(latest["reference"]), "PAYMENT"), consistent=True)
        if other is not None and other["status"] == PAID:
            return True
        try:
            repo.update_existing(
                pointer,
                set_values={"reference": key.pk, "attemptId": row["attemptId"]},
                expect=("reference", latest["reference"]),
                what="payment",
            )
        except Conflict:
            continue  # The visit was asked for again, or paid, in between.
        return False


def _off_the_list(repo: Repository, key: Key, also: Item) -> Item:
    return repo.update_existing(
        key,
        set_values=also,
        remove=("unresolvedOf", "unresolvedAt", "unresolvedReason"),
        what="payment",
    )


def _view(row: Item, visit: Item, person: dict[str, str | None]) -> dict[str, Any]:
    return {
        "paymentId": row["pk"],
        "reason": row.get("unresolvedReason"),
        "since": row.get("unresolvedAt"),
        "startedAt": row.get("startedAt"),
        "amountMinor": int(row["amount"]),
        "currency": row.get("currency", "XAF"),
        "payerPhone": row.get("payerPhone"),
        "transId": row.get("transId"),
        "visit": {
            "appointmentId": visit["appointmentId"],
            "reference": visit.get("reference"),
            "startAt": visit.get("startAt"),
            "state": visit.get("state"),
            "clinicId": visit.get("clinicId"),
            "patientProfileId": visit.get("patientProfileId"),
        },
        "patient": person,
    }


def _may(principal: Principal, visit: Item) -> bool:
    subject = Subject(
        tenant_id=principal.tenant_id,
        patient_profile_id=visit.get("patientProfileId"),
        clinic_id=str(visit.get("clinicId") or ""),
    )
    # Nobody at the desk settles a payment of their own.
    caller = permissions.effective_principal(principal, subject)
    return permissions.allows(caller, "payment.resolve", subject)


def listed(repo: Repository, principal: Principal) -> dict[str, Any]:
    """The oldest first: that patient has waited longest."""
    permissions.require(principal, "payment.resolve")
    rows = repo.query_index(UNRESOLVED_INDEX, "unresolvedOf", principal.tenant_id)
    main = Repository()
    where = {
        str(r["pk"]): keys.appointment(principal.tenant_id, str(r["appointmentId"])) for r in rows
    }
    visits = main.get_many(list(dict.fromkeys(where.values())))
    mine: list[tuple[Item, Item]] = []
    for row in rows:
        at = where[str(row["pk"])]
        visit = visits.get((at.pk, at.sk))
        if visit is not None and _may(principal, visit):
            mine.append((row, visit))
    names = People(main).patient_names(
        principal.tenant_id, [str(visit["patientProfileId"]) for _, visit in mine]
    )
    return {
        "payments": [
            _view(row, visit, names[str(visit["patientProfileId"])]) for row, visit in mine
        ]
    }


def _one(repo: Repository, principal: Principal, payment_id: str) -> tuple[Key, Item]:
    """The payment, if it is on the list and in the caller's unit; otherwise no such payment."""
    permissions.require(principal, "payment.resolve")
    if not payments.WEBHOOK_REFERENCE.fullmatch(payment_id):
        raise NotFound("no such payment")
    key = Key(payment_id, "PAYMENT")
    row = repo.get(key, consistent=True)
    if row is None or row.get("tenantId") != principal.tenant_id:
        raise NotFound("no such payment")
    visit = Repository().get(keys.appointment(principal.tenant_id, str(row["appointmentId"])))
    if visit is None or not _may(principal, visit):
        raise NotFound("no such payment")
    audit.about(str(visit.get("patientProfileId") or ""))
    return key, row


def route(event: dict[str, Any], repo: Repository, principal: Principal) -> dict[str, Any]:
    if event.get("resource") == PAYMENTS_PATH:
        return responses.ok(listed(repo, principal))
    key, row = _one(repo, principal, requests.path_parameter(event, "id"))
    if event.get("resource") == PAYMENT_CHECK_PATH:
        if payments._terminal(row):
            # Settled by now, but the note that takes it off the list was lost.
            row = settled(repo, key, row) if row.get("unresolvedOf") else row
        else:
            row = payments._status(repo, key)
        return responses.ok(_answer(key, row))
    note = str(requests.json_body(event).get("note") or "").strip()
    if not note:
        raise Invalid("say in a few words what was found")
    if len(note) > LONGEST_NOTE:
        raise Invalid(f"keep the note under {LONGEST_NOTE} characters")
    if not row.get("unresolvedOf"):
        raise Conflict("that payment is no longer on the list")
    row = _off_the_list(
        repo,
        key,
        {
            "closedAt": instant(now()),
            "closedBy": principal.staff_id or principal.person_id,
            "closedNote": note,
            # A second payment is closed once it was returned, so it is not income.
            **({"givenBack": True} if row.get("unresolvedReason") == PAID_AGAIN else {}),
        },
    )
    return responses.ok(_answer(key, row))


def _answer(key: Key, row: Item) -> dict[str, Any]:
    return {
        "paymentId": key.pk,
        "status": row["status"],
        "paid": row["status"] == PAID,
        "listed": bool(row.get("unresolvedOf")),
    }
