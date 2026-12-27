"""A clinician's working hours, and time taken away from them.

    GET    /clinicians/{id}/availability      hours and time off from today
    PUT    /clinicians/{id}/hours             replace the week (FR-DIR-03)
    POST   /clinicians/{id}/time-off          take time away (FR-DIR-04, FR-DIR-05, FR-STF-10)
    DELETE /clinicians/{id}/time-off/{groupId} give it back
    GET    /clinicians/{id}/changes           what others changed, for the clinician
    POST   /clinicians/{id}/changes/seen      they have read it

Three kinds of time off, one stored shape (atria.data.availability):

    BLOCK        refused if a visit is inside; move or cancel it first, so the
                 patient is always told (FR-DIR-04)
    LEAVE        whole days; the visits inside are disrupted (FR-DIR-05)
    UNAVAILABLE  a window, often today; the visits inside are disrupted and
                 each patient offered the next times (FR-STF-10)

Served by a function of its own (AvailabilityService in the API stack), the
only one besides booking that writes schedule data, so the directory and the
slot search stay read only.

Hours, blocks and leave are availability.write: the unit manager's alone
(ADR 0032). A clinician reads theirs, with who set them. Marking a clinician
unavailable is absence.report: a clinician themselves and the desk anyone in
the unit, for today only, because somebody who falls ill cannot wait for the
manager. A longer or later absence is leave under another name, so it needs
availability.write too.

Hours may change under visits already booked. They stand, and `visitsOutside`
names those the new hours no longer cover until somebody moves or cancels
them.

A change somebody else makes is kept for the clinician, who is emailed about it
and shown it in Atria until they say they have read it (ADR 0040). What they
change themselves is no news to them.

The time off is written before the visits inside it are read: a booking or a
move checks it before holding any time (services/booking/free_time), and the
read that follows sees any booking that beat it.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from aws_lambda_powertools import Logger

from atria.core import booking as rules
from atria.core import lifecycle, permissions, schedule, schedule_notice
from atria.core.errors import AtriaError, Conflict, Forbidden, Invalid
from atria.core.permissions import Subject
from atria.core.principal import Principal
from atria.data import keys
from atria.data.availability import Availability
from atria.data.booking import Booking
from atria.data.people import People
from atria.data.repository import Item, Repository
from atria.http import requests, responses
from atria.http.handler import api
from atria.http.views import appointment_view

logger = Logger(service="atria-directory")


def availability(data: Booking) -> Availability:
    """Hours and time off live beside the bookings, in the same table."""
    return Availability(data.repository)


def _clinician(
    principal: Principal, event: dict[str, Any], data: Booking, permission: str
) -> tuple[str, str]:
    """The clinician in the path and their unit, once the caller may act on them."""
    clinician_id = requests.path_parameter(event, "id")
    membership = data.bookable_clinician(principal.tenant_id, clinician_id)
    clinic_id = str(membership["clinicId"])
    permissions.require(
        principal,
        permission,
        Subject(
            tenant_id=principal.tenant_id, clinician_profile_id=clinician_id, clinic_id=clinic_id
        ),
    )
    return clinician_id, clinic_id


def _visits_outside(
    principal: Principal,
    data: Booking,
    clinician_id: str,
    unit: dict[str, Any],
    hours: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Visits still ahead that the hours do not cover, soonest first.

    Only for somebody who may open them, and without a name: opening the visit
    is what reads the patient's data, and what the audit log records. One whose
    patient was already asked to choose a new time is left out: they were told.
    """
    tenant_id = principal.tenant_id
    subject = Subject(
        tenant_id=tenant_id, clinician_profile_id=clinician_id, clinic_id=str(unit["clinicId"])
    )
    if not permissions.allows(principal, "appointment.read", subject):
        return []
    zone = data.zone(tenant_id)
    outside = []
    for visit in data.ahead_of(tenant_id, clinician_id):
        if visit.get("state") == "DISRUPTED" or visit.get("sessionId") or not visit.get("endAt"):
            continue
        starts = rules.parse_instant(visit["startAt"], name="startAt")
        ends = rules.parse_instant(visit["endAt"], name="endAt")
        # A public holiday closes the unit; it is not a change of hours.
        window = schedule.working_window(
            hours, unit.get("openingHours"), starts.astimezone(zone).date(), zone=zone
        )
        if window and window.opens_at <= starts and ends <= window.closes_at:
            continue
        outside.append(
            {
                "appointmentId": visit["appointmentId"],
                "reference": visit.get("reference"),
                "startAt": visit["startAt"],
                "endAt": visit["endAt"],
            }
        )
    return outside


def _hours_view(hours: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        str(item["weekday"]): {"start": item["startTime"], "end": item["endTime"]} for item in hours
    }


def _time_off_view(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Each block or leave once, with the dates it covers."""
    groups: dict[str, dict[str, Any]] = {}
    for item in items:
        group = groups.setdefault(
            str(item.get("groupId") or item.get("availabilityExceptionId")),
            {
                "groupId": item.get("groupId") or item.get("availabilityExceptionId"),
                "kind": item.get("source") or "BLOCK",
                "from": item["exceptionDate"],
                "to": item["exceptionDate"],
                "startTime": item.get("startTime"),
                "endTime": item.get("endTime"),
                "reason": item.get("reason"),
            },
        )
        group["from"] = min(group["from"], item["exceptionDate"])
        group["to"] = max(group["to"], item["exceptionDate"])
    return list(groups.values())


def read(principal: Principal, event: dict[str, Any], *, data: Booking) -> dict[str, Any]:
    clinician_id, clinic_id = _clinician(principal, event, data, "availability.read")
    today = data.now().astimezone(data.zone(principal.tenant_id)).date().isoformat()
    store = availability(data)
    hours = store.hours(principal.tenant_id, clinician_id)
    unit = data.clinic(principal.tenant_id, clinic_id)
    counted: dict[str, Any] = {}
    if requests.query_parameter(event, "from"):
        # How many visits that time holds, so a person sees it before taking it away.
        asked: dict[str, object] = {
            name: requests.query_parameter(event, name)
            for name in ("from", "to", "startTime", "endTime")
        }
        days = schedule.exception_days(asked, today=dt.date.fromisoformat(today))
        start, end = schedule.exception_span(asked, days=days)
        windows = schedule.exception_windows(days, start, end, zone=data.zone(principal.tenant_id))
        counted["visitsInside"] = sum(
            1
            for a in _inside(data, principal.tenant_id, clinician_id, windows)
            if a.get("state") != "DISRUPTED"
        )
        # Already in the building: these are told in person, not by a message.
        counted["patientsHere"] = len(_here(data, principal.tenant_id, clinician_id, windows))
    return {
        **counted,
        # Who to ask. Nobody means no hours can be set until an administrator
        # gives the unit a manager.
        "managers": [
            f"{p.get('givenName', '')} {p.get('familyName', '')}".strip()
            for p in People(data.repository).unit_managers(principal.tenant_id, clinic_id)
        ],
        "hoursChangedAt": max((str(item.get("updatedAt") or "") for item in hours), default="")
        or None,
        "visitsOutside": _visits_outside(
            principal, data, clinician_id, {**unit, "clinicId": clinic_id}, hours
        ),
        "clinicianProfileId": clinician_id,
        "clinicId": clinic_id,
        # No hours of their own means the unit's opening hours apply.
        "usesUnitHours": not hours,
        "hours": _hours_view(hours),
        "unitHours": unit.get("openingHours") or {},
        "timeOff": _time_off_view(store.exceptions(principal.tenant_id, clinician_id, since=today)),
    }


def _keep_for(
    principal: Principal, data: Booking, clinician_id: str, clinic_id: str, change: Item
) -> None:
    """Keep a change for the clinician it was made for, unless they made it.

    The hours or the time off are already saved. Failing the request now would
    tell the manager they were not, so a failure here is only recorded.
    """
    if principal.staff_id == clinician_id:
        return
    try:
        availability(data).record_change(
            tenant_id=principal.tenant_id,
            clinician_id=clinician_id,
            clinic_id=clinic_id,
            actor_person_id=principal.person_id,
            at=data.now(),
            change=change,
        )
    except Exception:
        logger.exception(
            "the clinician was not told of a change", extra={"clinicianProfileId": clinician_id}
        )


def set_hours(principal: Principal, event: dict[str, Any], *, data: Booking) -> dict[str, Any]:
    clinician_id, clinic_id = _clinician(principal, event, data, "availability.write")
    minutes = rules.grid_unit_minutes(data.tenant(principal.tenant_id))
    hours = schedule.validate_hours(requests.json_body(event), minutes=minutes)
    unit = data.clinic(principal.tenant_id, clinic_id)
    unit_hours = unit.get("openingHours")
    before = schedule_notice.week_worked(
        availability(data).hours(principal.tenant_id, clinician_id), unit_hours
    )
    written = availability(data).set_hours(
        tenant_id=principal.tenant_id,
        clinician_id=clinician_id,
        clinic_id=clinic_id,
        hours=hours,
        actor_person_id=principal.person_id,
        at=rules.instant(data.now()),
    )
    logger.info("hours set", extra={"clinicianProfileId": clinician_id, "days": len(written)})
    after = schedule_notice.week_worked(written, unit_hours)
    if after != before:
        _keep_for(
            principal,
            data,
            clinician_id,
            clinic_id,
            {"what": schedule_notice.HOURS, "before": before, "after": after},
        )
    return {
        "clinicianProfileId": clinician_id,
        "usesUnitHours": not written,
        "hours": _hours_view(written),
        "visitsOutside": _visits_outside(
            principal, data, clinician_id, {**unit, "clinicId": clinic_id}, written
        ),
    }


def _inside(
    data: Booking, tenant_id: str, clinician_id: str, windows: list[schedule.Window]
) -> list[dict[str, Any]]:
    """The visits still holding time inside any of the windows.

    One that has already ended is left out: its patient came or did not, and
    a clinician leaving afterwards changes neither.
    """
    now = data.now()
    since = rules.instant(min(w.opens_at for w in windows) - dt.timedelta(days=1))
    until = rules.instant(max(w.closes_at for w in windows))
    found = data.calendar(tenant_id, clinician_id, since=since, until=until)
    return [
        a
        for a in found
        if lifecycle.is_scheduled(str(a.get("state")))
        and rules.parse_instant(a["endAt"], name="endAt") > now
        and any(
            schedule.overlaps(
                w,
                rules.parse_instant(a["startAt"], name="startAt"),
                rules.parse_instant(a["endAt"], name="endAt"),
            )
            for w in windows
        )
    ]


HERE = ("ARRIVED", "IN_CONSULTATION")


def _here(
    data: Booking, tenant_id: str, clinician_id: str, windows: list[schedule.Window]
) -> list[dict[str, Any]]:
    """The clinician's patients in the building, whose doctor these windows take away.

    One who has waited past their time counts too: they are still waiting.
    """
    now, zone = data.now(), data.zone(tenant_id)
    today = now.astimezone(zone).date()
    left = [w for w in windows if w.closes_at > now and w.opens_at.astimezone(zone).date() <= today]
    if not left:
        return []
    until = max(w.closes_at for w in left)
    since = rules.instant(now - dt.timedelta(days=1))
    return [
        a
        for a in data.calendar(tenant_id, clinician_id, since=since, until=rules.instant(until))
        if a.get("state") in HERE
        and rules.parse_instant(a["startAt"], name="startAt").astimezone(zone).date() == today
    ]


def _require_not_off_already(
    held: list[dict[str, Any]], days: list[dt.date], start: str | None, end: str | None
) -> None:
    """The same time is taken away once, or undoing it would have to be done twice."""

    def covered(day: dt.date) -> bool:
        return any(
            item.get("exceptionDate") == day.isoformat()
            and (
                item.get("startTime") is None
                or (
                    start is not None
                    and end is not None
                    and str(item["startTime"]) <= start
                    and str(item["endTime"]) >= end
                )
            )
            for item in held
        )

    if all(covered(day) for day in days):
        raise Conflict("that time is already taken off", detail={"rule": "ALREADY_OFF"})


def _permission(kinds: set[str], days: list[dt.date], *, today: dt.date) -> str:
    """What taking this time away, or giving it back, needs (SAME_DAY_ABSENCE)."""
    sudden = kinds == {"UNAVAILABLE"} and all(day == today for day in days)
    return "absence.report" if sudden else "availability.write"


def take_time_off(principal: Principal, event: dict[str, Any], *, data: Booking) -> dict[str, Any]:
    body = requests.json_body(event)
    kind = str(body.get("kind") or "").upper()
    if kind not in schedule.EXCEPTION_KINDS:
        raise Invalid("kind is required", detail={"allowed": list(schedule.EXCEPTION_KINDS)})
    today = data.now().astimezone(data.zone(principal.tenant_id)).date()
    days = schedule.exception_days(body, today=today)
    clinician_id, clinic_id = _clinician(
        principal, event, data, _permission({kind}, days, today=today)
    )
    reason = rules.require_reason(
        str(body.get("reason") or "") or None, by_staff=True, action="take time away from"
    )
    tenant_id = principal.tenant_id
    zone = data.zone(tenant_id)
    now = data.now()
    start, end = schedule.exception_span(body, days=days)
    if kind == "LEAVE" and start is not None:
        raise Invalid("leave is whole days; to take part of a day, block it or mark it unavailable")
    windows = schedule.exception_windows(days, start, end, zone=zone)

    store = availability(data)
    _require_not_off_already(store.exceptions(tenant_id, clinician_id), days, start, end)
    written = store.add_exceptions(
        tenant_id=tenant_id,
        clinician_id=clinician_id,
        days=days,
        start=start,
        end=end,
        source=kind,
        reason=reason or "",
        actor_person_id=principal.person_id,
        at=rules.instant(now),
    )
    group = str(written[0]["groupId"])
    affected = _inside(data, tenant_id, clinician_id, windows)
    here = _here(data, tenant_id, clinician_id, windows)

    if kind == "BLOCK" and (affected or here):
        # Give the time back: a block never lands on a visit silently.
        store.remove_group(tenant_id, clinician_id, group)
        raise Conflict(
            "that time holds visits; move or cancel them first so each patient is told",
            detail={"references": [a.get("reference") for a in (*affected, *here)]},
        )

    off: Item = {
        "what": schedule_notice.TIME_OFF,
        "kind": kind,
        "groupId": group,
        "from": days[0].isoformat(),
        "to": days[-1].isoformat(),
        "startTime": start,
        "endTime": end,
    }
    _keep_for(principal, data, clinician_id, clinic_id, off)

    disrupted: list[dict[str, Any]] = []
    # Somebody already in the building is named, so that nobody is left waiting
    # for a clinician who has gone.
    unchanged = [appointment_view(a) for a in here]
    for appointment in affected:
        if appointment.get("state") == "DISRUPTED":
            # Asked already, for time taken away earlier.
            continue
        try:
            moved, _event = data.move(
                tenant_id=tenant_id,
                appointment=appointment,
                to_state="DISRUPTED",
                kind="DISRUPTED",
                actor_person_id=principal.person_id,
                actor_role=None,
                reason=reason,
                fields={"disruptedAt": rules.instant(now), "disruptionGroupId": group},
            )
        except Conflict:
            # It changed while this ran (cancelled, arrived). Staff are told, so
            # that nobody is left waiting for a clinician who has gone.
            unchanged.append(appointment_view(appointment))
            continue
        disrupted.append(appointment_view(moved))
    logger.info(
        "time taken away",
        extra={
            "clinicianProfileId": clinician_id,
            "kind": kind,
            "days": len(days),
            "disrupted": len(disrupted),
            "unchanged": len(unchanged),
        },
    )
    return {
        "groupId": group,
        "kind": kind,
        "from": days[0].isoformat(),
        "to": days[-1].isoformat(),
        "startTime": start,
        "endTime": end,
        "disrupted": disrupted,
        "unchanged": unchanged,
    }


def give_back(principal: Principal, event: dict[str, Any], *, data: Booking) -> dict[str, Any]:
    """Undo time off. Disrupted visits stay disrupted: each patient was already asked.

    Whoever may report today's absence may also take it back, or the desk that
    picked the wrong name could not put it right. A block, a leave or an
    absence on another day is the manager's to undo.
    """
    group = requests.path_parameter(event, "groupId")
    held = availability(data).exceptions(principal.tenant_id, requests.path_parameter(event, "id"))
    mine = [item for item in held if item.get("groupId") == group]
    clinician_id, clinic_id = _clinician(
        principal,
        event,
        data,
        _permission(
            {str(item.get("source")) for item in mine},
            [dt.date.fromisoformat(str(item["exceptionDate"])) for item in mine],
            today=data.now().astimezone(data.zone(principal.tenant_id)).date(),
        ),
    )
    removed = availability(data).remove_group(principal.tenant_id, clinician_id, group)
    given = _time_off_view(removed)[0]
    _keep_for(
        principal,
        data,
        clinician_id,
        clinic_id,
        {**given, "what": schedule_notice.TIME_OFF, "givenBack": True, "reason": None},
    )
    return {"groupId": group, "dates": [item["exceptionDate"] for item in removed]}


def _own(principal: Principal, event: dict[str, Any], data: Booking) -> str:
    """The clinician in the path, who must be the caller: this is their own news."""
    clinician_id, _clinic_id = _clinician(principal, event, data, "availability.read")
    if principal.staff_id != clinician_id:
        raise Forbidden("only the clinician themselves reads this")
    return clinician_id


def changes(principal: Principal, event: dict[str, Any], *, data: Booking) -> dict[str, Any]:
    """What others changed in the caller's hours and time off, and they have not read yet."""
    clinician_id = _own(principal, event, data)
    today = data.now().astimezone(data.zone(principal.tenant_id)).date().isoformat()
    unread = [
        c
        for c in availability(data).changes(principal.tenant_id, clinician_id)
        if not c.get("seenAt")
    ]
    left = [
        c
        for c in schedule_notice.settle(unread)
        # Time off that is over is no longer news, whoever took it.
        if c["what"] == schedule_notice.HOURS or str(c["to"]) >= today
    ]
    people = data.repository.get_many(
        [keys.person(p) for p in {str(c["byPersonId"]) for c in left}]
    )
    names = {
        str(p["personId"]): f"{p.get('givenName') or ''} {p.get('familyName') or ''}".strip()
        for p in people.values()
    }
    return {
        # To say all of it is read: past the last one shown there may be some
        # that came to nothing.
        "upTo": unread[-1]["at"] if unread else None,
        "changes": [
            {
                "changeId": c["changeId"],
                "what": c["what"],
                "at": c["at"],
                "by": names.get(str(c["byPersonId"])) or None,
                "days": c.get("days"),
                "kind": c.get("kind"),
                "givenBack": bool(c.get("givenBack")),
                "from": c.get("from"),
                "to": c.get("to"),
                "startTime": c.get("startTime"),
                "endTime": c.get("endTime"),
            }
            for c in left
        ],
    }


def seen(principal: Principal, event: dict[str, Any], *, data: Booking) -> dict[str, Any]:
    """The caller has read their changes, up to the one they name.

    A change made while the page was open has a later time, so it stays."""
    clinician_id = _own(principal, event, data)
    upto = rules.instant(
        rules.parse_instant(str(requests.json_body(event).get("upTo") or ""), name="upTo")
    )
    at = rules.instant(data.now())
    store = availability(data)
    for change in store.changes(principal.tenant_id, clinician_id):
        if not change.get("seenAt") and str(change["at"]) <= upto:
            store.mark_change(change, seenAt=at)
    return changes(principal, event, data=data)


_booking: Booking | None = None


def booking() -> Booking:
    global _booking
    if _booking is None:
        _booking = Booking(Repository())
    return _booking


@api
def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """The routes above."""
    principal = requests.principal_from(event)
    method = str(event.get("httpMethod", "")).upper()
    resource = str(event.get("resource", ""))
    data = booking()
    if method == "GET" and resource.endswith("/availability"):
        return responses.ok(read(principal, event, data=data))
    if method == "PUT" and resource.endswith("/hours"):
        return responses.ok(set_hours(principal, event, data=data))
    if method == "POST" and resource.endswith("/time-off"):
        return responses.created(take_time_off(principal, event, data=data))
    if method == "DELETE" and resource.endswith("/time-off/{groupId}"):
        return responses.ok(give_back(principal, event, data=data))
    if method == "GET" and resource.endswith("/changes"):
        return responses.ok(changes(principal, event, data=data))
    if method == "POST" and resource.endswith("/changes/seen"):
        return responses.ok(seen(principal, event, data=data))
    raise AtriaError(f"no handler for {method} {resource}")
