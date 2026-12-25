"""Reading the audit trail back (FR-ADM-04, FR-ADM-05).

    GET /audit?from=&to=&actor=&action=&kind=         a page of entries, newest first
    GET /audit/export?from=&to=&actor=&action=&kind=  the same entries as a CSV file

audit.read decides who reaches it: a tenant administrator reads the tenant's
entries, a unit manager their unit's, and nobody else any. Dates are UTC days,
a week back by default and a month at most.

A listed entry says how many patients it touched, not who they were: the
console shows aggregates by default (FR-ADM-05). The export names each
patient profile, and is itself recorded (http.audit), so finding out who
looked at a record leaves a record too.

Nothing here writes, edits or deletes an entry.
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
from typing import Any

from atria.core import permissions, schedule
from atria.core.errors import AtriaError, Invalid
from atria.core.principal import Principal
from atria.data import keys
from atria.data.audit import MAX_DAYS, READ, WRITE, AuditLog
from atria.data.repository import Item, Repository
from atria.http import audit as recorder
from atria.http import paging, requests, responses
from atria.http.handler import api

DEFAULT_DAYS = 7

# One file, not a paging protocol. A month of a hospital's entries fits.
MAX_EXPORT = 10_000

# The export reads as the console does (2026-10-07): headings and labels in
# words, as the Audit log screen shows them, with the action's code and every
# identifier kept beside them so the file still answers an audit question.
EXPORT_COLUMNS = (
    "When (UTC)",
    "Who",
    "Role",
    "Action",
    "Action code",
    "Kind",
    "Record",
    "Record ID",
    "Unit ID",
    "Patient IDs",
    "Reason",
    "Before and after",
    "Flags",
    "IP address",
    "Device",
    "Request ID",
    "Entry ID",
)

ROLE_LABEL = {
    "PATIENT": "Patient",
    "RECEPTIONIST": "Receptionist",
    "CLINICIAN": "Clinician",
    "CLINIC_MANAGER": "Unit manager",
    "TENANT_ADMIN": "Administrator",
}

KIND_LABEL = {"READ": "Read only", "WRITE": "Change"}

# The Audit log screen's words for each action (web/src/staff/AuditLog.tsx).
ACTION_LABEL = {
    "appointment.read": "Opened a visit",
    "appointment.create": "Booked a visit",
    "appointment.cancel": "Cancelled a visit",
    "appointment.reschedule": "Moved a visit",
    "appointment.confirm": "Confirmed a visit",
    "appointment.arrive": "Recorded an arrival",
    "appointment.start": "Started a consultation",
    "appointment.complete": "Completed a visit",
    "appointment.no_show": "Marked a no-show",
    "appointment.place": "Set a procedure's time",
    "appointment.decline": "Declined a procedure request",
    "care_context.read": "Read intake answers",
    "care_context.write": "Wrote intake answers",
    "patient.create": "Registered a patient",
    "patient.read": "Opened a patient's record",
    "patient.search": "Searched for a patient",
    "queue.read": "Viewed the queue",
    "queue.ticket": "Gave a queue place",
    "queue.call_next": "Called the next patient",
    "queue.ticket_read": "Opened a queue place",
    "queue.invite": "Invited patients to come early",
    "queue.policy_unit": "Changed a unit's queue rules",
    "queue.policy_session": "Changed a session's queue rules",
    "appointment.urgent": "Marked a patient urgent",
    "appointment.invite_reply": "Recorded an invitation's answer",
    "message.log": "Read the message log",
    "payment.read": "Checked a payment",
    "payment.start": "Asked for a payment",
    "patient.delete": "Deleted a patient account",
    "patient.restore": "Restored a patient account",
    "request.inbox": "Viewed procedure requests",
    "schedule.day": "Viewed a unit's day",
    "schedule.calendar": "Viewed a calendar",
    "availability.hours": "Changed working hours",
    "availability.time_off": "Took time off",
    "availability.give_back": "Gave back time off",
    "session.publish": "Published a session",
    "session.close": "Closed a session",
    "session.doctors": "Changed a session's doctors",
    "settings.tenant": "Changed hospital settings",
    "settings.unit": "Changed a unit",
    "settings.unit_create": "Added a unit",
    "settings.unit_delete": "Removed a unit",
    "settings.type_create": "Added a visit type",
    "settings.type_change": "Changed a visit type",
    "settings.form_create": "Added an intake form",
    "settings.form_change": "Changed an intake form",
    "settings.fee_band": "Changed a fee",
    "staff.create": "Created a staff account",
    "staff.update_roles": "Changed a role",
    "staff.suspend": "Suspended an account",
    "staff.reinstate": "Reinstated an account",
    "staff.delete": "Deleted a staff account",
    "staff.restore": "Restored a staff account",
    "staff.reset_authenticator": "Reset an authenticator",
    "staff.priority_allowance": "Changed a priority allowance",
    "staff.reset_password": "Issued a temporary password",
    "staff.update_profile": "Corrected clinician details",
    "audit.export": "Exported the audit log",
}

SUBJECT_LABEL = {
    "APPOINTMENT": "Visit",
    "APPOINTMENT_TYPE": "Visit type",
    "AUDIT_LOG": "Audit log",
    "CLINIC": "Unit day list",
    "CLINICIAN": "Clinician",
    "FEE_BAND": "Fee",
    "INTAKE_FORM": "Intake form",
    "MESSAGES": "Message log",
    "PATIENT": "Patient record",
    "REGISTER": "Patient register",
    "SESSION": "Queue session",
    "STAFF": "Staff account",
    "TENANT": "Hospital settings",
}


def _when(instant: object) -> str:
    """2026-10-07T14:09:31Z as 2026-10-07 14:09:31: a spreadsheet reads it as a time."""
    return str(instant or "").replace("T", " ").rstrip("Z")


def _value(value: object) -> str:
    """One recorded value, in words a spreadsheet can hold."""
    if value is None or value == "":
        return "nothing"
    if isinstance(value, list | tuple):
        return ", ".join(_value(v) for v in value) or "nothing"
    if isinstance(value, dict):
        return json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)
    return str(value)


def log() -> AuditLog:
    return recorder.audit_log()


def date_range(event: dict[str, Any], *, today: dt.date) -> tuple[dt.date, dt.date]:
    raw_from = requests.query_parameter(event, "from")
    raw_to = requests.query_parameter(event, "to")
    last = schedule.parse_date(raw_to, name="to") if raw_to else today
    first = (
        schedule.parse_date(raw_from, name="from")
        if raw_from
        else last - dt.timedelta(days=DEFAULT_DAYS - 1)
    )
    if last < first:
        raise Invalid("to is before from")
    if (last - first).days + 1 > MAX_DAYS:
        raise Invalid("that range is wider than the log reads", detail={"maximumDays": MAX_DAYS})
    return first, last


def in_scope(principal: Principal, entries: list[Item]) -> list[Item]:
    """The entries the caller's audit.read scope reaches."""
    scope = permissions.require(principal, "audit.read")
    if scope == "tenant":
        return entries
    if scope == "clinic" and principal.clinic_id:
        return [e for e in entries if e.get("clinicId") == principal.clinic_id]
    return []


def matches(
    entry: Item,
    *,
    actor: str | None,
    action: str | None,
    kind: str | None = None,
    role: str | None = None,
) -> bool:
    if kind and entry.get("kind") != kind:
        return False
    if role and entry.get("actorRole") != role:
        return False
    if actor and actor not in (entry.get("actorPersonId"), entry.get("actorStaffId")):
        return False
    if action:
        name = str(entry.get("action") or "")
        # "appointment" asks for every appointment action.
        return name == action or name.startswith(f"{action}.")
    return True


def names(repository: Repository, person_ids: set[str]) -> dict[str, str]:
    found = repository.get_many([keys.person(p) for p in sorted(person_ids)])
    named: dict[str, str] = {}
    for person_id in person_ids:
        key = keys.person(person_id)
        person = found.get((key.pk, key.sk), {})
        full = " ".join(str(person.get(part) or "") for part in ("givenName", "familyName")).strip()
        named[person_id] = full or "Unknown account"
    return named


def selected(principal: Principal, event: dict[str, Any]) -> tuple[dict[str, Any], list[Item]]:
    """The range asked for, and the entries in it the caller may read and asked for."""
    permissions.require(principal, "audit.read")
    store = log()
    first, last = date_range(event, today=store.now().date())
    reachable = in_scope(principal, store.entries(principal.tenant_id, first, last))
    actor = requests.query_parameter(event, "actor") or None
    action = requests.query_parameter(event, "action") or None
    kind = (requests.query_parameter(event, "kind") or "").upper() or None
    if kind not in (None, READ, WRITE):
        raise Invalid("unknown value for kind", detail={"allowed": [READ, WRITE]})
    role = (requests.query_parameter(event, "role") or "").upper() or None
    if role is not None and role not in ROLE_LABEL:
        raise Invalid("unknown value for role", detail={"allowed": list(ROLE_LABEL)})
    chosen = [e for e in reachable if matches(e, actor=actor, action=action, kind=kind, role=role)]
    return {
        "from": first.isoformat(),
        "to": last.isoformat(),
        "reachable": reachable,
    }, chosen


def entry_view(entry: Item, named: dict[str, str]) -> dict[str, Any]:
    actor = str(entry.get("actorPersonId") or "")
    return {
        "auditEntryId": entry.get("auditEntryId"),
        "occurredAt": entry.get("occurredAt"),
        "actorPersonId": actor,
        "actorName": named.get(actor, "Unknown account"),
        "actorRole": entry.get("actorRole"),
        "action": entry.get("action"),
        "kind": entry.get("kind"),
        "subjectType": entry.get("subjectType"),
        "subjectId": entry.get("subjectId"),
        "clinicId": entry.get("clinicId"),
        "patientCount": len(entry.get("patientProfileIds") or []),
        "reason": entry.get("reason"),
        # What a role, a fee or a setting was, and what it became.
        "changes": list(entry.get("changes") or []),
        "flags": list(entry.get("flags") or []),
        "source": {"ip": (entry.get("source") or {}).get("ip", "")},
    }


def listing(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    window, chosen = selected(principal, event)
    reachable = window.pop("reachable")
    shown, more = paging.page(chosen, event)
    named = names(
        log().repository,
        {str(e["actorPersonId"]) for e in reachable if e.get("actorPersonId")},
    )
    # Everyone and everything in the range, for the filters: choosing an actor
    # should not make the other actors disappear from the menu.
    actors = sorted(
        {
            str(e["actorPersonId"]): {
                "personId": str(e["actorPersonId"]),
                "name": named.get(str(e["actorPersonId"]), "Unknown account"),
                "role": e.get("actorRole"),
            }
            for e in reachable
            if e.get("actorPersonId")
        }.values(),
        key=lambda a: str(a["name"]),
    )
    return {
        **window,
        **more,
        "entries": [entry_view(e, named) for e in shown],
        "actors": actors,
        "actions": sorted({str(e.get("action")) for e in reachable if e.get("action")}),
    }


def export(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    window, chosen = selected(principal, event)
    if len(chosen) > MAX_EXPORT:
        raise Invalid(
            "that is more than one file holds; narrow the dates or the filters",
            detail={"maximumRows": MAX_EXPORT, "rows": len(chosen)},
        )
    named = names(
        log().repository, {str(e["actorPersonId"]) for e in chosen if e.get("actorPersonId")}
    )
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(EXPORT_COLUMNS)
    for e in chosen:
        source = e.get("source") or {}
        action = str(e.get("action") or "")
        writer.writerow(
            [
                _when(e.get("occurredAt")),
                named.get(str(e.get("actorPersonId") or ""), "Unknown account"),
                ROLE_LABEL.get(str(e.get("actorRole") or ""), e.get("actorRole") or ""),
                ACTION_LABEL.get(action, action),
                action,
                KIND_LABEL.get(str(e.get("kind") or ""), e.get("kind") or ""),
                SUBJECT_LABEL.get(str(e.get("subjectType") or ""), e.get("subjectType") or ""),
                e.get("subjectId"),
                e.get("clinicId") or "",
                " ".join(e.get("patientProfileIds") or []),
                e.get("reason") or "",
                "; ".join(
                    f"{c.get('field')}: {_value(c.get('before'))} to {_value(c.get('after'))}"
                    for c in e.get("changes") or []
                ),
                " ".join(e.get("flags") or []),
                source.get("ip", ""),
                source.get("userAgent", ""),
                source.get("requestId", ""),
                e.get("auditEntryId"),
            ]
        )
    name = f"Atria Audit log {window['from']} to {window['to']}.csv"
    csv_response = responses.response(
        200, None, headers={"Content-Disposition": f'attachment; filename="{name}"'}
    )
    csv_response["headers"]["Content-Type"] = "text/csv; charset=utf-8"
    # The byte-order mark lets Excel open accented names intact.
    csv_response["body"] = "﻿" + out.getvalue()
    return csv_response


# FR-STF-13: what the weekly list is made of.
CHANGES = ("appointment.cancel", "appointment.reschedule")
# Time off that took patients' times away: one entry, however many it touched.
DISRUPTS = "availability.time_off"


def weekly_changes(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """Staff reschedules and cancellations in a week, grouped by who made them (FR-STF-13).

    Read-only, from the audit trail, so it cannot disagree with it. The week
    is the Monday given (UTC days), this week by default. Each actor's changes
    are listed with their reasons and flags, flagged ones first.
    """
    permissions.require(principal, "audit.read")
    store = log()
    raw = requests.query_parameter(event, "week")
    today = store.now().date()
    monday = schedule.parse_date(raw, name="week") if raw else today
    monday -= dt.timedelta(days=monday.weekday())
    sunday = monday + dt.timedelta(days=6)
    entries = (
        [
            e
            for e in in_scope(
                principal, store.entries(principal.tenant_id, monday, min(sunday, today))
            )
            if e.get("kind") == WRITE
            and (
                e.get("action") in CHANGES
                or (e.get("action") == DISRUPTS and e.get("patientProfileIds"))
            )
        ]
        if monday <= today
        else []
    )
    named = names(
        store.repository, {str(e["actorPersonId"]) for e in entries if e.get("actorPersonId")}
    )
    groups: dict[str, dict[str, Any]] = {}
    for e in entries:
        actor = str(e.get("actorPersonId") or "")
        group = groups.setdefault(
            actor,
            {
                "actorPersonId": actor,
                "actorName": named.get(actor, "Unknown account"),
                "actorRole": e.get("actorRole"),
                "cancellations": 0,
                "reschedules": 0,
                "disrupted": 0,
                "flagged": 0,
                "changes": [],
            },
        )
        touched = len(e.get("patientProfileIds") or [])
        if e.get("action") == DISRUPTS:
            group["disrupted"] += touched
        else:
            group[
                "cancellations" if e.get("action") == "appointment.cancel" else "reschedules"
            ] += 1
        group["flagged"] += 1 if e.get("flags") else 0
        group["changes"].append(
            {
                "auditEntryId": e.get("auditEntryId"),
                "occurredAt": e.get("occurredAt"),
                "action": e.get("action"),
                "appointmentId": None if e.get("action") == DISRUPTS else e.get("subjectId"),
                "patients": touched,
                "reason": e.get("reason"),
                "flags": list(e.get("flags") or []),
            }
        )
    ordered = sorted(
        groups.values(),
        key=lambda g: (
            -int(g["flagged"]),
            -(int(g["cancellations"]) + int(g["reschedules"]) + int(g["disrupted"])),
            g["actorName"],
        ),
    )
    for group in ordered:
        group["changes"].sort(key=lambda c: (not c["flags"], str(c["occurredAt"])))
    return {
        "week": monday.isoformat(),
        "to": sunday.isoformat(),
        "actors": ordered,
        # Visits, not entries: one stretch of time off may take several.
        "total": sum(
            int(g["cancellations"]) + int(g["reschedules"]) + int(g["disrupted"]) for g in ordered
        ),
        "flagged": sum(1 for e in entries if e.get("flags")),
    }


@api
def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """GET /audit and GET /audit/export."""
    principal = requests.principal_from(event)
    method = str(event.get("httpMethod", "")).upper()
    resource = str(event.get("resource", ""))
    if method == "GET" and resource.endswith("/audit/changes"):
        return responses.ok(weekly_changes(principal, event))
    if method == "GET" and resource.endswith("/audit/export"):
        return export(principal, event)
    if method == "GET" and resource.endswith("/audit"):
        return responses.ok(listing(principal, event))
    raise AtriaError(f"no handler for {method} {resource}")
