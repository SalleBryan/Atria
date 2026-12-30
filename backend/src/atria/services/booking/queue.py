"""Sessions and the general consultation queue (FR-BKG-09 to FR-BKG-11, FR-BKG-13).

    POST /clinics/{id}/sessions         a unit manager publishes a session
    GET  /clinics/{id}/sessions         the unit's sessions, today onwards, to book into
    GET  /sessions/{id}                 one session, with how full it is
    POST /sessions/{id}/tickets         a place in the queue, for oneself or at the desk
    GET  /sessions/{id}/queue           the desk's live queue, in position order
    GET  /appointments/{id}/ticket      the patient's own place: patients ahead, expected start
    POST /sessions/{id}/next            a doctor takes the next patient who has arrived
    POST /sessions/{id}/invites         the desk invites booked patients to come early (ADR 0022 R4)
    POST /appointments/{id}/invite-reply  a patient (or the desk, for a phone reply) answers one
    PATCH /sessions/{id}                the desk changes how many doctors run it today
    POST /sessions/{id}/close           the manager closes it, cancelling who still waits

The general line queues rather than holding time (D-01). A position is the
server's, from the order requests arrived in; a body that names a position is
refused, not ignored (guard SERVER_ASSIGNED_ORDER). Walk-ins join the same
queue at the desk, so online and physical tickets are one ordered list
(FR-BKG-13). No doctor is named until the patient is called in.
"""

from __future__ import annotations

import datetime as dt
from dataclasses import replace
from typing import Any
from zoneinfo import ZoneInfo

from aws_lambda_powertools import Logger

from atria.core import booking as rules
from atria.core import permissions, queue, schedule
from atria.core import settings as setting_rules
from atria.core.errors import Conflict, Forbidden, Invalid, NotFound
from atria.core.permissions import Subject
from atria.core.principal import Principal
from atria.data import keys
from atria.data.availability import Availability
from atria.data.catalogue import Catalogue
from atria.data.ledger import Ledger
from atria.data.people import People
from atria.data.sessions import Sessions, window_of
from atria.data.terms import VisitTerms, fee_in
from atria.http import audit, requests
from atria.http.views import appointment_view
from atria.services.booking.appointments import (
    booking,
    no_shows,
    require_guardian,
    role_used,
    subject_of,
)

logger = Logger(service="atria-queue")

_sessions: Sessions | None = None

SESSION_FIELDS = (
    "sessionId",
    "clinicId",
    "sessionDate",
    "startTime",
    "endTime",
    "rosteredClinicianCount",
    "expectedThroughputPerHour",
    "actualThroughputPerHour",
    "capacity",
    "issuedTickets",
    "status",
)

# Staff issue a general ticket to someone at the desk or on the phone.
TICKET_CHANNELS = ("WALK_IN", "PHONE")


def sessions() -> Sessions:
    global _sessions
    if _sessions is None:
        _sessions = Sessions(booking().repository, clock=booking().now)
    return _sessions


def use(store: Sessions | None) -> None:
    """Point the service at a store. For tests."""
    global _sessions
    _sessions = store


def part_of_day(start: str) -> str:
    hour = int(start[:2])
    return "MORNING" if hour < 12 else "AFTERNOON" if hour < 17 else "EVENING"


def session_view(session: dict[str, Any]) -> dict[str, Any]:
    shown = {name: session.get(name) for name in SESSION_FIELDS}
    capacity = int(session.get("capacity") or 0)
    taken = int(session.get("issuedTickets") or 0) - int(session.get("cancelledTickets") or 0)
    return {
        **shown,
        "taken": max(0, taken),
        "remaining": max(0, capacity - taken),
        "partOfDay": part_of_day(str(session.get("startTime") or "08:00")),
    }


def publish(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    clinic_id = requests.path_parameter(event, "id")
    data = booking()
    data.clinic(principal.tenant_id, clinic_id)
    permissions.require(
        principal, "session.publish", Subject(tenant_id=principal.tenant_id, clinic_id=clinic_id)
    )
    body = requests.json_body(event)
    if "capacity" in body:
        # Capacity is derived from the doctors and the pace, never typed (FR-BKG-10).
        raise Invalid("capacity is worked out from the doctors rostered and cannot be set")
    zone = data.zone(principal.tenant_id)
    tenant = data.tenant(principal.tenant_id)
    day, start, end, rostered = queue.validate_session(
        body,
        zone=zone,
        today=data.now().astimezone(zone).date(),
        minutes=rules.grid_unit_minutes(tenant),
    )
    store = sessions()
    clash = [
        s
        for s in store.for_unit(principal.tenant_id, clinic_id, day, day)
        if s.get("status") != "CLOSED"
        and not (end <= str(s["startTime"]) or start >= str(s["endTime"]))
    ]
    if clash:
        raise Conflict(
            "that overlaps a session already published", detail={"sessionId": clash[0]["sessionId"]}
        )
    per_hour = queue.throughput(store.closed_for_unit(principal.tenant_id, clinic_id))
    day_window = queue.SessionWindow(
        opens_at=dt.datetime.combine(day, dt.time.fromisoformat(start), tzinfo=zone),
        closes_at=dt.datetime.combine(day, dt.time.fromisoformat(end), tzinfo=zone),
    )
    made = store.publish(
        tenant_id=principal.tenant_id,
        clinic_id=clinic_id,
        day=day,
        start=start,
        end=end,
        rostered=rostered,
        per_hour=per_hour,
        capacity=queue.capacity(day_window, rostered=rostered, per_hour=per_hour),
        published_by=principal.person_id,
    )
    return session_view(made)


def list_for_unit(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    clinic_id = requests.path_parameter(event, "id")
    data = booking()
    data.clinic(principal.tenant_id, clinic_id)
    zone = data.zone(principal.tenant_id)
    today = data.now().astimezone(zone).date()
    raw_from = requests.query_parameter(event, "from")
    raw_to = requests.query_parameter(event, "to")
    first = schedule.parse_date(raw_from, name="from") if raw_from else today
    last = schedule.parse_date(raw_to, name="to") if raw_to else first + dt.timedelta(days=13)
    if (last - first).days > 31:
        raise Invalid("that range is wider than a month")
    found = sessions().for_unit(principal.tenant_id, clinic_id, first, last)
    if not principal.is_staff:
        # A patient sees what they can take a place in: not a session that
        # has closed, nor one whose hours are already over today.
        now = data.now()
        found = [
            s
            for s in found
            if s.get("status") != "CLOSED"
            and str(s["sessionDate"]) >= today.isoformat()
            and now < window_of(s, zone).closes_at
        ]
    shown = [session_view(s) for s in found]
    if principal.is_staff:
        for session, view in zip(found, shown, strict=True):
            view["over"] = is_over(principal.tenant_id, session, zone)
    return {
        "clinicId": clinic_id,
        "from": first.isoformat(),
        "to": last.isoformat(),
        "sessions": shown,
    }


def is_over(tenant_id: str, session: dict[str, Any], zone: ZoneInfo) -> bool:
    """Whether the desk is done with a session, so its next one is the one to show.

    A manager may forget to close the morning. Its hours have then ended and
    nobody is left in the room, and it must not hide the afternoon's queue. One
    that runs late, with patients still here, is not over.
    """
    if session.get("status") == "CLOSED":
        return True
    if booking().now() < window_of(session, zone).closes_at:
        return False
    here = ("ARRIVED", "IN_CONSULTATION")
    return not any(
        t.get("state") in here for t in sessions().tickets(tenant_id, str(session["sessionId"]))
    )


def one(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    session = sessions().session(principal.tenant_id, requests.path_parameter(event, "id"))
    return session_view(session)


def general_type(tenant_id: str, clinic_id: str) -> dict[str, Any]:
    """The general consultation this unit offers."""
    for kind in Catalogue(booking().repository).appointment_types(tenant_id):
        if kind.get("serviceLine") == "GENERAL" and setting_rules.offered_at(kind, clinic_id):
            return kind
    raise NotFound("this unit runs no general consultation queue")


def walk_in_fee(tenant_id: str, clinic_id: str, terms: VisitTerms) -> dict[str, Any] | None:
    """The fee a walk-in will be asked for: that of the unit's general consultation, today."""
    today = booking().now().date().isoformat()
    try:
        kind = general_type(tenant_id, clinic_id)
        return fee_in(terms.on(kind.get("appointmentTypeId"), today))
    except NotFound:
        return None


def issue(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    body = requests.json_body(event) if event.get("body") else {}
    if "position" in body or "arrivalWindowStart" in body:
        raise Invalid(
            "a place in the queue is assigned by the server",
            detail={"rule": "SERVER_ASSIGNED_ORDER"},
        )
    store = sessions()
    data = booking()
    session = store.session(principal.tenant_id, requests.path_parameter(event, "id"))
    clinic_id = str(session["clinicId"])

    target = body.get("patientProfileId")
    # A staff member taking a place for themselves is a patient here
    # (guard SELF_SUBJECT_DROPS_STAFF_SCOPE).
    own = principal.patient_profile_id is not None and target in (
        None,
        principal.patient_profile_id,
    )
    caller = principal.as_patient() if principal.is_staff and own else principal
    by_patient = not caller.is_staff
    patient_id = caller.patient_profile_id if by_patient else str(target or "")
    if not patient_id:
        raise Invalid("patientProfileId is required")
    subject = Subject(
        tenant_id=principal.tenant_id, patient_profile_id=patient_id, clinic_id=clinic_id
    )
    # A patient's own place is a booking; staff adding someone is a walk-in,
    # which a clinician may do for their unit's queue though they book visits
    # only for themselves.
    permission = "appointment.create" if by_patient else "queue.add_walk_in"
    permissions.require(caller, permission, subject)
    profile = data.patient_profile(principal.tenant_id, patient_id)

    extra: dict[str, Any] = {}
    if by_patient:
        # A deleted account waiting out its 30 days takes no place until restored.
        me = data.repository.get(keys.person(caller.person_id)) or {}
        if me.get("deletion"):
            raise Conflict("this account is deleted; restore it to book again")
        require_guardian(data, principal.tenant_id, profile)
        channel = "ONLINE"
    else:
        channel = str(body.get("channel") or "WALK_IN").upper()
        if channel not in TICKET_CHANNELS:
            raise Invalid(
                "a queue ticket at the desk is a walk-in or a phone call",
                detail={"allowed": list(TICKET_CHANNELS)},
            )
        if channel == "PHONE":
            extra["callbackPhone"] = rules.callback_number(body)

    zone = data.zone(principal.tenant_id)
    today = data.now().astimezone(zone).date()
    if channel == "WALK_IN" and str(session["sessionDate"]) > today.isoformat():
        # A walk-in is someone at the desk now, as it is for a visit.
        raise Invalid("a walk-in joins today's queue; for another day, take it as a phone call")
    if (
        str(session["sessionDate"]) < today.isoformat()
        or data.now() >= window_of(session, zone).closes_at
    ):
        raise Conflict("that session is over")
    kind = general_type(principal.tenant_id, clinic_id)
    if by_patient and str(kind.get("bookableBy", "BOTH")) == "STAFF":
        raise Invalid("this queue is joined at the desk")

    tickets = store.tickets(principal.tenant_id, str(session["sessionId"]))
    if queue.has_place(tickets, patient_id):
        raise Conflict("this patient already has a place in that session")

    window = window_of(session, zone)
    policy, _source = policy_in_force(principal.tenant_id, session)
    rostered, planned = _pace(session)
    start = queue.expected_start(
        window,
        ahead=sum(1 for t in tickets if queue.still_ahead(t, data.now(), policy)),
        rostered=rostered,
        per_hour=queue.pace(tickets, per_hour=planned),
        now=data.now(),
    )
    if by_patient and start >= window.closes_at:
        # The desk may still add someone it can see; a patient would travel for nothing.
        raise Conflict(
            "that session ends before their turn would come", detail={"rule": "TURN_AFTER_CLOSING"}
        )
    arrival = queue.arrival_window(start)
    if by_patient:
        rules.require_within_strikes(
            data.tenant(principal.tenant_id),
            no_shows=no_shows(
                data, principal.tenant_id, patient_id, data.tenant(principal.tenant_id)
            ),
            now=data.now(),
            start_at=arrival[0],
        )
    made = store.issue(
        tenant_id=principal.tenant_id,
        session=session,
        patient_profile_id=patient_id,
        appointment_type_id=str(kind["appointmentTypeId"]),
        channel=channel,
        actor_person_id=caller.person_id,
        actor_role=role_used(caller, permission),
        window=arrival,
        given_up=sum(1 for t in tickets if t.get("state") in queue.GIVEN_UP),
        extra={
            **extra,
            "terms": VisitTerms(data.repository, principal.tenant_id).on(
                kind["appointmentTypeId"], data.now().date().isoformat()
            ),
        },
    )
    if channel == "WALK_IN" and str(session["sessionDate"]) == today.isoformat():
        # A walk-in is somebody at the desk now, so they are here already.
        made, _event = data.move(
            tenant_id=principal.tenant_id,
            appointment=made,
            to_state="ARRIVED",
            kind="ARRIVED",
            actor_person_id=caller.person_id,
            actor_role=role_used(caller, permission),
            fields={"arrivedAt": rules.instant(data.now())},
        )
    tenant = data.tenant(principal.tenant_id)
    if not tenant.get("firstAppointmentAt"):
        data.mark_first_appointment(principal.tenant_id, str(made["createdAt"]))
    fresh = store.session(principal.tenant_id, str(session["sessionId"]))
    audit.about(patient_id)
    return {**appointment_view(made), **ticket_fields(made, fresh)}


def ticket_fields(appointment: dict[str, Any], session: dict[str, Any]) -> dict[str, Any]:
    """What a ticket shows beside the appointment: Nth of M, the window, the part of day."""
    return {
        "position": appointment.get("position"),
        "of": int(session.get("issuedTickets") or 0),
        "arrivalWindowStart": appointment.get("arrivalWindowStart"),
        "arrivalWindowEnd": appointment.get("arrivalWindowEnd"),
        "partOfDay": part_of_day(str(session.get("startTime") or "08:00")),
        "sessionStatus": session.get("status"),
    }


def recalculate(tenant_id: str, session_id: str) -> int:
    """Move waiting tickets' windows to the session's real pace. The count moved.

    Only a move past the tenant's threshold is written, and each written move
    texts the patient (services.notify.outbox), so a small drift is absorbed.
    A window that has opened is a promise and stays where it is: moved, its
    patient could never be late, and would be texted all morning (ADR 0022 R3).
    Someone already late is nobody's turn, so others do not wait for them.
    """
    store = sessions()
    data = booking()
    session = store.session(tenant_id, session_id)
    if session.get("status") == "CLOSED":
        return 0
    zone = data.zone(tenant_id)
    threshold = int(data.tenant(tenant_id).get("queueMoveThresholdMinutes") or 30)
    window = window_of(session, zone)
    now = data.now()
    policy, _source = policy_in_force(tenant_id, session)
    rostered, planned = _pace(session)
    tickets = store.tickets(tenant_id, session_id)
    per_hour = queue.pace(tickets, per_hour=planned)
    moved = 0
    ahead = 0
    for ticket in tickets:
        if ticket.get("state") in queue.WAITING and not queue.is_due(ticket, now):
            start = queue.expected_start(
                window, ahead=ahead, rostered=rostered, per_hour=per_hour, now=now
            )
            arrival = queue.arrival_window(start)
            if queue.moved_enough(
                str(ticket.get("arrivalWindowStart") or ""), arrival[0], threshold_minutes=threshold
            ):
                store.set_window(tenant_id, str(ticket["appointmentId"]), arrival)
                moved += 1
        if queue.still_ahead(ticket, now, policy):
            ahead += 1
    if moved:
        logger.info("queue windows moved", extra={"sessionId": session_id, "moved": moved})
    return moved


def start_holds(tenant_id: str, session: dict[str, Any], policy: queue.Policy) -> None:
    """Start the clock when a free doctor waits for a booked patient (ADR 0022 R2).

    Kept when the desk's page reads the queue, not only when somebody presses
    Call: the page offers no call during a hold, so nothing else would start it
    and the few minutes would never run out.
    """
    store = sessions()
    now = booking().now()
    tickets = store.tickets(tenant_id, str(session["sessionId"]))
    rostered, _planned = _pace(session)
    if session.get("status") == "CLOSED" or not queue.doctor_free(tickets, rostered=rostered):
        return
    for appointment_id in queue.next_call(tickets, now, policy).start_hold:
        store.set_fields(tenant_id, appointment_id, {"holdStartedAt": rules.instant(now)})


def live_queue(principal: Principal, event: dict[str, Any], *, people: People) -> dict[str, Any]:
    session_id = requests.path_parameter(event, "id")
    store = sessions()
    session = store.session(principal.tenant_id, session_id)
    permissions.require(
        principal,
        "queue.read",
        Subject(tenant_id=principal.tenant_id, clinic_id=str(session["clinicId"])),
    )
    if not principal.is_staff:
        raise Forbidden("the live queue is the desk's")
    recalculate(principal.tenant_id, session_id)
    auto_invite(principal.tenant_id, session)
    policy, _source = policy_in_force(principal.tenant_id, session)
    start_holds(principal.tenant_id, session, policy)
    tickets = store.tickets(principal.tenant_id, session_id)
    seen = [t for t in tickets if t.get("state") in ("COMPLETED", "AWAITING_FEEDBACK")]
    window = window_of(session, booking().zone(principal.tenant_id))
    elapsed = max(
        0.0, (min(booking().now(), window.closes_at) - window.opens_at).total_seconds() / 3600
    )
    rostered = int(session.get("rosteredClinicianCount") or 1)
    terms = VisitTerms(booking().repository, principal.tenant_id)
    return {
        **session_view(session),
        "appointments": [
            {
                **appointment_view(t),
                **ticket_flags(t, booking().now(), policy),
                "fee": terms.fee(t),
            }
            for t in tickets
        ],
        "walkInFee": walk_in_fee(principal.tenant_id, str(session["clinicId"]), terms),
        "patients": people.patient_names(
            principal.tenant_id, [str(t["patientProfileId"]) for t in tickets]
        ),
        "waiting": sum(1 for t in tickets if t.get("state") in queue.WAITING),
        "arrived": sum(1 for t in tickets if t.get("state") == "ARRIVED"),
        "inConsultation": sum(1 for t in tickets if t.get("state") == "IN_CONSULTATION"),
        "seen": len(seen),
        # Planned against actual so far (FR-BKG-13).
        "plannedPerHour": float(str(session.get("expectedThroughputPerHour") or 0)) * rostered,
        "actualPerHour": round(len(seen) / elapsed, 2) if elapsed >= 0.25 else None,
        "callPreview": call_preview(tickets, session, policy),
        "heldPhone": held_phone(principal.tenant_id, tickets, policy),
        "policy": policy_view(principal.tenant_id, session),
        "invites": invite_outlook(tickets, session, policy),
    }


def ticket_outlook(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The patient's own place, live: how many are ahead and when they are likely seen.

    Only counts and times leave here, never another patient (FR-BKG-11). The
    caller must be allowed to read this appointment, the same as reading it.
    """
    appointment_id = requests.path_parameter(event, "id")
    appointment = booking().appointment(principal.tenant_id, appointment_id)
    subject = subject_of(appointment)
    caller = permissions.effective_principal(principal, subject)
    permissions.require(caller, "appointment.read", subject)
    session_id = appointment.get("sessionId")
    if not session_id:
        raise NotFound("this booking is not a place in a queue")
    looked = requests.query_parameter(event, "opened") == "1"
    if looked and appointment.get("ticketAwaitedAt") and not principal.is_staff:
        # The person opened the page or came back to it. A page left open asks
        # again by itself, and nobody may be reading it: that answers no push,
        # or the text behind it is dropped and they never hear.
        booking().ticket_opened(principal.tenant_id, appointment_id)
    store = sessions()
    session = store.session(principal.tenant_id, str(session_id))
    tickets = store.tickets(principal.tenant_id, str(session_id))
    mine = next((t for t in tickets if t.get("appointmentId") == appointment_id), appointment)
    rostered, per_hour = _pace(session)
    policy, _source = policy_in_force(principal.tenant_id, session)
    return {
        "appointmentId": appointment_id,
        "state": mine.get("state"),
        "position": mine.get("position"),
        "sessionStatus": session.get("status"),
        "issuedTickets": session.get("issuedTickets"),
        "arrivalWindowStart": mine.get("arrivalWindowStart"),
        "arrivalWindowEnd": mine.get("arrivalWindowEnd"),
        # What coming late means, in the unit's own terms (R3).
        "lateGraceMinutes": policy.late_grace_minutes,
        "invite": queue.invite_view(mine, booking().now()),
        **queue.outlook(
            tickets,
            mine,
            booking().now(),
            per_hour=per_hour,
            clinicians=rostered,
            policy=policy,
        ),
    }


def held_phone(tenant_id: str, tickets: list[dict[str, Any]], policy: queue.Policy) -> str | None:
    """The number to ring for the patient the doctor is held for: the desk has minutes."""
    data = booking()
    hold = queue.next_call(tickets, data.now(), policy).hold
    if hold is None:
        return None
    ticket = next(t for t in tickets if str(t["appointmentId"]) == hold.appointment_id)
    if ticket.get("callbackPhone"):
        return str(ticket["callbackPhone"])
    profile = data.repository.get(keys.patient_profile(tenant_id, str(ticket["patientProfileId"])))
    person = data.repository.get(keys.person(str((profile or {}).get("personId")))) or {}
    return str(person.get("phoneE164") or "") or None


def ticket_flags(ticket: dict[str, Any], now: dt.datetime, policy: queue.Policy) -> dict[str, Any]:
    """What the desk needs to see about a ticket beside its state (ADR 0022)."""
    waiting = ticket.get("state") in queue.WAITING
    return {
        "due": waiting and queue.is_due(ticket, now),
        "late": queue.is_late(ticket, now, policy)
        if ticket.get("state") in (*queue.WAITING, "ARRIVED")
        else False,
        "bypassCount": int(str(ticket.get("bypassCount") or 0)),
        "urgent": bool(ticket.get("urgent")),
        "invite": queue.invite_view(ticket, now),
    }


def call_preview(
    tickets: list[dict[str, Any]], session: dict[str, Any], policy: queue.Policy
) -> dict[str, Any]:
    """What calling the next patient would do now, so the desk sees the cost first (R5)."""
    now = booking().now()
    decision = queue.next_call(tickets, now, policy)
    per_hour = float(
        str(session.get("expectedThroughputPerHour") or queue.SEEDED_THROUGHPUT_PER_HOUR)
    )
    minutes = queue.expected_consult_minutes(tickets, per_hour=per_hour)
    ends = now + dt.timedelta(minutes=minutes)
    bypassed = [
        {
            "appointmentId": str(t["appointmentId"]),
            "position": int(str(t.get("position") or 0)),
            "windowEnd": t.get("arrivalWindowEnd"),
        }
        for t in decision.bypassed
    ]
    breach = any((end := queue.window_end(t)) is not None and ends > end for t in decision.bypassed)
    return {
        "candidate": str(decision.candidate["appointmentId"]) if decision.candidate else None,
        "bypassed": bypassed,
        "hold": (
            {
                "appointmentId": decision.hold.appointment_id,
                "position": decision.hold.position,
                "until": rules.instant(decision.hold.until),
                # Until a doctor is free nobody is kept waiting, so no clock runs.
                "running": any(
                    t.get("holdStartedAt")
                    for t in tickets
                    if str(t["appointmentId"]) == decision.hold.appointment_id
                ),
            }
            if decision.hold
            else None
        ),
        "expectedConsultMinutes": minutes,
        "wouldBreachWindow": breach,
    }


def policy_in_force(tenant_id: str, session: dict[str, Any]) -> tuple[queue.Policy, dict[str, str]]:
    """The queue rules in force for a session, and which level set each (ADR 0022)."""
    data = booking()
    unit = data.clinic(tenant_id, str(session["clinicId"])).get("queuePolicy")
    return queue.resolve_policy(
        data.tenant(tenant_id),
        unit if isinstance(unit, dict) else None,
        session.get("policy") if isinstance(session.get("policy"), dict) else None,
    )


def set_unit_policy(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """A unit's own queue rules, over the tenant's defaults. null clears one."""
    clinic_id = requests.path_parameter(event, "id")
    permissions.require(
        principal, "queue.configure", Subject(tenant_id=principal.tenant_id, clinic_id=clinic_id)
    )
    changes = queue.policy_changes(requests.json_body(event))
    data = booking()
    clinic = data.clinic(principal.tenant_id, clinic_id)
    current = clinic.get("queuePolicy")
    kept = dict(current) if isinstance(current, dict) else {}
    for name, value in changes.items():
        if value is None:
            kept.pop(name, None)
        else:
            kept[name] = value
    data.repository.update_existing(
        keys.clinic(principal.tenant_id, clinic_id), set_values={"queuePolicy": kept}, what="unit"
    )
    return policy_view(principal.tenant_id, {"clinicId": clinic_id, "policy": None})


def read_unit_policy(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The queue rules in force for a unit, and which level set each."""
    clinic_id = requests.path_parameter(event, "id")
    permissions.require(
        principal, "queue.read", Subject(tenant_id=principal.tenant_id, clinic_id=clinic_id)
    )
    return policy_view(principal.tenant_id, {"clinicId": clinic_id})


def set_session_policy(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The desk adjusts the rules for one session. null clears one."""
    store = sessions()
    session = store.session(principal.tenant_id, requests.path_parameter(event, "id"))
    permissions.require(
        principal,
        "queue.tune_session",
        Subject(tenant_id=principal.tenant_id, clinic_id=str(session["clinicId"])),
    )
    if session.get("status") == "CLOSED":
        raise Conflict("that session is closed")
    changes = queue.policy_changes(requests.json_body(event))
    current = session.get("policy")
    kept = dict(current) if isinstance(current, dict) else {}
    for name, value in changes.items():
        if value is None:
            kept.pop(name, None)
        else:
            kept[name] = value
    store.update(principal.tenant_id, str(session["sessionId"]), {"policy": kept})
    return policy_view(principal.tenant_id, {**session, "policy": kept})


def policy_view(tenant_id: str, session: dict[str, Any]) -> dict[str, Any]:
    policy, source = policy_in_force(tenant_id, session)
    return {
        "holdMinutes": policy.hold_minutes,
        "lateGraceMinutes": policy.late_grace_minutes,
        "maxBypass": policy.max_bypass,
        "inviteLeadMinutes": policy.invite_lead_minutes,
        "inviteFanout": policy.invite_fanout,
        "inviteOpenMinutes": policy.invite_open_minutes,
        "earlyCallInvites": policy.early_call_invites,
        "source": source,
    }


def _pace(session: dict[str, Any]) -> tuple[int, float]:
    return (
        int(session.get("rosteredClinicianCount") or 1),
        float(str(session.get("expectedThroughputPerHour") or queue.SEEDED_THROUGHPUT_PER_HOUR)),
    )


def _window(session: dict[str, Any]) -> queue.SessionWindow:
    return window_of(session, booking().zone(str(session["tenantId"])))


def invite_outlook(
    tickets: list[dict[str, Any]], session: dict[str, Any], policy: queue.Policy
) -> dict[str, Any]:
    """What the desk may do about early-call invitations now (ADR 0022 R4)."""
    now = booking().now()
    rostered, per_hour = _pace(session)
    eligible = queue.invite_targets(
        tickets, now, policy, rostered=rostered, per_hour=per_hour, window=_window(session)
    )
    return {
        "mode": policy.early_call_invites,
        "fanout": policy.invite_fanout,
        "openMinutes": policy.invite_open_minutes,
        "open": sum(1 for t in tickets if queue.invite_status(t, now) == "open"),
        "eligible": [str(t["appointmentId"]) for t in eligible],
    }


def write_invites(
    tenant_id: str, targets: tuple[dict[str, Any], ...], policy: queue.Policy, *, by: str
) -> list[str]:
    """Record an invitation on each ticket. The stream turns each write into one SMS."""
    data = booking()
    now = data.now()
    closes = now + dt.timedelta(minutes=policy.invite_open_minutes)
    sent = []
    for ticket in targets:
        sessions().set_fields(
            tenant_id,
            str(ticket["appointmentId"]),
            {
                "inviteSentAt": rules.instant(now),
                "inviteExpiresAt": rules.instant(closes),
                "inviteBy": by,
            },
        )
        sent.append(str(ticket["appointmentId"]))
    if sent:
        logger.info("early-call invitations sent", extra={"count": len(sent), "by": by})
    return sent


def auto_invite(tenant_id: str, session: dict[str, Any]) -> list[str]:
    """In automatic mode, invite whoever the rules allow. Never blocks anyone (R4).

    There is no scheduler yet, so this runs when the desk's live queue is read and
    after a call; both happen as often as a doctor frees up while the desk is open.
    """
    if session.get("status") == "CLOSED":
        return []
    policy, _source = policy_in_force(tenant_id, session)
    if policy.early_call_invites != "auto":
        return []
    rostered, per_hour = _pace(session)
    tickets = sessions().tickets(tenant_id, str(session["sessionId"]))
    targets = queue.invite_targets(
        tickets,
        booking().now(),
        policy,
        rostered=rostered,
        per_hour=per_hour,
        window=_window(session),
    )
    return write_invites(tenant_id, targets, policy, by="system")


def invite(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The desk invites booked patients who are not here to come earlier (ADR 0022 R4).

    With no body it invites everyone the rules allow right now; with
    appointmentIds it invites only those among them. An invitation never holds
    the doctor and moves nobody.
    """
    store = sessions()
    session = store.session(principal.tenant_id, requests.path_parameter(event, "id"))
    permissions.require(
        principal,
        "queue.invite",
        Subject(tenant_id=principal.tenant_id, clinic_id=str(session["clinicId"])),
    )
    if session.get("status") == "CLOSED":
        raise Conflict("that session is closed")
    body = requests.json_body(event) if event.get("body") else {}
    wanted = body.get("appointmentIds")
    if wanted is not None and (
        not isinstance(wanted, list) or not wanted or not all(isinstance(i, str) for i in wanted)
    ):
        raise Invalid("appointmentIds is a list of ticket ids")
    policy, _source = policy_in_force(principal.tenant_id, session)
    rostered, per_hour = _pace(session)
    tickets = store.tickets(principal.tenant_id, str(session["sessionId"]))
    targets = queue.invite_targets(
        tickets,
        booking().now(),
        policy,
        rostered=rostered,
        per_hour=per_hour,
        window=_window(session),
    )
    if wanted is not None:
        allowed = {str(t["appointmentId"]) for t in targets}
        refused = sorted(set(wanted) - allowed)
        if refused:
            raise Conflict(
                "those tickets cannot be invited now",
                detail={"rule": "NOT_INVITABLE", "appointmentIds": refused},
            )
        targets = tuple(t for t in targets if str(t["appointmentId"]) in set(wanted))
    if not targets:
        raise Conflict(
            "nobody can be invited right now",
            detail={"rule": "NOBODY_TO_INVITE"},
        )
    sent = write_invites(principal.tenant_id, targets, policy, by=principal.person_id)
    audit.about(*(str(t.get("patientProfileId") or "") for t in targets))
    return {"invited": sent, "openMinutes": policy.invite_open_minutes}


def reply_invite(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """A patient answers an early-call invitation; the desk may record a phone reply.

    YES records the reply and an ETA, NO records the refusal; neither changes the
    ticket's place or state. A YES does not check anyone in: the patient arrives
    and is checked in like any arrival (R4).
    """
    appointment_id = requests.path_parameter(event, "id")
    data = booking()
    appointment = data.appointment(principal.tenant_id, appointment_id)
    subject = subject_of(appointment)
    caller = permissions.effective_principal(principal, subject)
    permissions.require(caller, "queue.reply_invite", subject)
    body = requests.json_body(event) if event.get("body") else {}
    answer = str(body.get("answer") or "").upper()
    if answer not in ("YES", "NO"):
        raise Invalid("answer is YES or NO")
    if not appointment.get("sessionId") or not appointment.get("inviteSentAt"):
        raise Conflict("there is no invitation to answer", detail={"rule": "NO_INVITATION"})
    now = data.now()
    status = queue.invite_status(appointment, now)
    if status in ("accepted", "declined"):
        if appointment.get("inviteAnswer") == answer:
            return {**appointment_view(appointment), "invite": queue.invite_view(appointment, now)}
        raise Conflict("that invitation was already answered", detail={"rule": "ALREADY_ANSWERED"})
    if status == "expired":
        raise Conflict("that invitation has closed", detail={"rule": "INVITATION_CLOSED"})
    if appointment.get("state") not in queue.WAITING:
        raise Conflict("that place is no longer waiting")
    session = sessions().session(principal.tenant_id, str(appointment["sessionId"]))
    if session.get("status") == "CLOSED":
        raise Conflict("that session is closed")
    fields: dict[str, Any] = {"inviteAnswer": answer, "inviteReplyAt": rules.instant(now)}
    if answer == "YES":
        # The patient has until the invitation's own closing time to be here.
        fields["inviteEta"] = appointment.get("inviteExpiresAt")
    changed = data.repository.update_existing(
        keys.appointment(principal.tenant_id, appointment_id), set_values=fields, what="appointment"
    )
    return {**appointment_view(changed), "invite": queue.invite_view(changed, now)}


def require_ready(tenant_id: str, clinic_id: str, clinician_id: str) -> None:
    """A doctor takes a patient only when here and with nobody else.

    The second check is also what makes pressing Call again safe after an answer
    was lost: it is refused instead of sending the doctor a second patient.
    """
    data = booking()
    now = data.now()
    zone = data.zone(tenant_id)
    today = now.astimezone(zone).date()
    away = schedule.blocked_windows(
        Availability(data.repository).exceptions(tenant_id, clinician_id), today, zone=zone
    )
    if any(block.opens_at <= now < block.closes_at for block in away):
        raise Conflict("that doctor is marked away now", detail={"rule": "CLINICIAN_AWAY"})
    # Read each one again: the day's index can be a moment behind a call just made.
    theirs = [
        str(a["appointmentId"])
        for a in data.clinic_day(tenant_id, clinic_id, today.isoformat())
        if a.get("clinicianProfileId") == clinician_id
    ]
    for appointment_id in theirs:
        visit = data.appointment(tenant_id, appointment_id)
        if visit.get("state") == "IN_CONSULTATION":
            raise Conflict(
                "that doctor still has a patient with them",
                detail={
                    "rule": "DOCTOR_HAS_PATIENT",
                    "appointmentId": appointment_id,
                    "reference": str(visit.get("reference") or ""),
                },
            )


def call_next(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The next patient who is here goes in to a doctor (FR-BKG-13, ADR 0022).

    A doctor calls their own next patient; the desk may name the doctor. The
    doctor is assigned here, at check-in, and not before. The doctor never waits
    when someone is here, except that a booked patient already passed over once
    holds the next free doctor for a few minutes; the desk may override with a
    reason (overrideHold and reason in the body).
    """
    session_id = requests.path_parameter(event, "id")
    store = sessions()
    session = store.session(principal.tenant_id, session_id)
    clinic_id = str(session["clinicId"])
    body = requests.json_body(event) if event.get("body") else {}
    clinician_id = str(body.get("clinicianProfileId") or principal.staff_id or "")
    if not principal.has_role("CLINICIAN") and not body.get("clinicianProfileId"):
        raise Invalid("say which doctor is free")
    subject = Subject(
        tenant_id=principal.tenant_id, clinic_id=clinic_id, clinician_profile_id=clinician_id
    )
    permissions.require(principal, "queue.assign_next", subject)
    if session.get("status") == "CLOSED":
        raise Conflict("that session is closed")
    membership = booking().bookable_clinician(principal.tenant_id, clinician_id)
    if membership.get("clinicId") != clinic_id:
        raise Invalid("that doctor does not work in this unit")
    data = booking()
    now = data.now()
    override = bool(body.get("overrideHold"))
    reason = str(body.get("reason") or "").strip()
    if override and not reason:
        raise Invalid("say why the doctor is not waiting for the booked patient")
    # With an override the hold is not honoured, and the desk's reason is kept (ADR 0022 R5).
    in_force, _source = policy_in_force(principal.tenant_id, session)
    policy = replace(in_force, max_bypass=10**6) if override else in_force
    tickets = store.tickets(principal.tenant_id, session_id)
    require_ready(principal.tenant_id, clinic_id, clinician_id)
    decision = queue.next_call(tickets, now, policy)
    for appointment_id in decision.late:
        store.set_fields(principal.tenant_id, appointment_id, {"lateAt": rules.instant(now)})
    for appointment_id in decision.start_hold:
        store.set_fields(principal.tenant_id, appointment_id, {"holdStartedAt": rules.instant(now)})
    if decision.hold is not None:
        raise Conflict(
            "the doctor is held for a booked patient who has not arrived yet",
            detail={
                "rule": "HELD_FOR_BOOKED_PATIENT",
                "heldFor": decision.hold.appointment_id,
                "position": decision.hold.position,
                "until": rules.instant(decision.hold.until),
            },
        )
    ticket = decision.candidate
    if ticket is None:
        raise Conflict("nobody who has arrived is waiting")
    fields: dict[str, Any] = {
        "clinicianProfileId": clinician_id,
        "consultationStartedAt": rules.instant(now),
    }
    if decision.bypassed:
        fields["bypassedAppointmentIds"] = [str(t["appointmentId"]) for t in decision.bypassed]
    if override and reason:
        fields["bypassOverrideReason"] = reason[:200]
    moved, _event = data.move(
        tenant_id=principal.tenant_id,
        appointment=ticket,
        to_state="IN_CONSULTATION",
        kind="CONSULTATION_STARTED",
        actor_person_id=principal.person_id,
        actor_role=role_used(principal, "queue.assign_next"),
        fields=fields,
    )
    for passed in decision.bypassed:
        store.set_fields(
            principal.tenant_id,
            str(passed["appointmentId"]),
            {"bypassCount": int(str(passed.get("bypassCount") or 0)) + 1},
        )
    if session.get("status") == "OPEN":
        try:
            store.update(
                principal.tenant_id, session_id, {"status": "RUNNING"}, expect=("status", "OPEN")
            )
        except Conflict:
            # Somebody else's call started it, or it has just been closed.
            logger.info("session already moved on", extra={"sessionId": session_id})
    recalculate(principal.tenant_id, session_id)
    auto_invite(principal.tenant_id, session)
    return appointment_view(moved)


def set_doctors(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The desk says how many doctors run the session today (FR-STF-10).

    The places follow from the doctors, and so do the arrival times: whoever's
    time moves past the tenant's threshold is told. A place already given is
    never taken back. With no doctor left the session is closed instead, which
    tells everyone waiting.
    """
    store = sessions()
    session = store.session(principal.tenant_id, requests.path_parameter(event, "id"))
    session_id = str(session["sessionId"])
    permissions.require(
        principal,
        "session.disrupt",
        Subject(tenant_id=principal.tenant_id, clinic_id=str(session["clinicId"])),
    )
    if session.get("status") == "CLOSED" or booking().now() >= _window(session).closes_at:
        raise Conflict("that session is over")
    body = requests.json_body(event)
    unknown = sorted(set(body) - {"rosteredClinicianCount"})
    if unknown:
        raise Invalid("only the number of doctors can be changed", detail={"unknown": unknown})
    rostered = queue.rostered_count(body.get("rosteredClinicianCount"))
    was, per_hour = _pace(session)
    changed = store.update(
        principal.tenant_id,
        session_id,
        {
            "rosteredClinicianCount": rostered,
            "capacity": queue.capacity(_window(session), rostered=rostered, per_hour=per_hour),
            # Kept with its time, so the pace is measured on the hours really worked.
            "doctorChanges": [
                *(session.get("doctorChanges") or []),
                {"at": rules.instant(booking().now()), "was": int(was), "count": rostered},
            ],
        },
    )
    return {**session_view(changed), "moved": recalculate(principal.tenant_id, session_id)}


CLOSED_REASON = "The session closed before their turn."


def cancel_waiting(principal: Principal, tenant_id: str, tickets: list[dict[str, Any]]) -> int:
    """Call off the places a closed session leaves, by the hospital: FULL, and each is told.

    Somebody already late when it closed did not come, which is theirs to
    answer for; the closing step records them as it does any other visit.
    """
    data = booking()
    now = data.now()
    tenant = data.tenant(tenant_id)
    ledger = Ledger(data.repository)
    terms = VisitTerms(data.repository, tenant_id)
    zone = data.zone(tenant_id)
    done = 0
    for ticket in tickets:
        decided = rules.cancellation(
            cancelled_by="CLINIC",
            start_at=rules.parse_instant(ticket["startAt"], name="startAt"),
            now=now,
            cancellation_window_minutes=terms.window(ticket),
        )
        entry = ledger.entry_for(
            tenant_id=tenant_id,
            appointment=ticket,
            outcome=decided.outcome,
            occurred_at=rules.instant(now),
            zone=zone,
        )
        try:
            data.cancel(
                tenant_id=tenant_id,
                appointment=ticket,
                cancellation=decided,
                actor_person_id=principal.person_id,
                actor_role=role_used(principal, "session.publish"),
                reason=CLOSED_REASON,
                minutes=rules.grid_unit_minutes(tenant),
                also=[entry],
            )
        except Conflict:
            # They gave it up themselves in the same moment.
            continue
        done += 1
    return done


def close(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The manager closes a session: its pace is measured and nobody is left waiting.

    It is not closed over somebody who is here or with a doctor, at any hour:
    once it is closed nobody can call them, and their visit would stay open
    without an outcome. Closing again finishes what an interrupted closing left.
    """
    session_id = requests.path_parameter(event, "id")
    store = sessions()
    tenant_id = principal.tenant_id
    session = store.session(tenant_id, session_id)
    permissions.require(
        principal,
        "session.publish",
        Subject(tenant_id=tenant_id, clinic_id=str(session["clinicId"])),
    )
    now = booking().now()
    window = _window(session)
    policy, _source = policy_in_force(tenant_id, session)
    tickets = store.tickets(tenant_id, session_id)
    waiting = [
        t for t in tickets if t.get("state") in queue.WAITING and not queue.is_late(t, now, policy)
    ]
    if session.get("status") == "CLOSED":
        if not waiting:
            raise Conflict("that session is already closed")
        closed = session
    else:
        here = sum(1 for t in tickets if t.get("state") in ("ARRIVED", "IN_CONSULTATION"))
        if here:
            raise Conflict(
                "there are patients here; see them before closing the session",
                detail={"rule": "PATIENTS_HERE", "here": here},
            )
        actual = queue.actual_throughput(
            tickets,
            window=window,
            rostered=int(session.get("rosteredClinicianCount") or 1),
            closed_at=now,
            changes=session.get("doctorChanges") or [],
        )
        # Closed first, so nobody takes a place while the others are called off;
        # then read again for one taken a moment before.
        closed = store.update(
            tenant_id,
            session_id,
            {
                "status": "CLOSED",
                "closedAt": rules.instant(now),
                "actualThroughputPerHour": str(actual),
            },
        )
        waiting = [
            t
            for t in store.tickets(tenant_id, session_id)
            if t.get("state") in queue.WAITING and not queue.is_late(t, now, policy)
        ]
    cancelled = cancel_waiting(principal, tenant_id, waiting)
    if cancelled:
        closed = {**closed, "cancelledTickets": store.recount(tenant_id, session_id)}
    logger.info("session closed", extra={"sessionId": session_id, "cancelled": cancelled})
    return {**session_view(closed), "cancelled": cancelled}


def route(principal: Principal, event: dict[str, Any], *, people: People) -> dict[str, Any] | None:
    """The queue's routes on the booking function, or None when the route is not one."""
    method = str(event.get("httpMethod", "")).upper()
    resource = str(event.get("resource", ""))
    if resource.endswith("/clinics/{id}/sessions"):
        if method == "POST":
            return publish(principal, event)
        if method == "GET":
            return list_for_unit(principal, event)
    if method == "GET" and resource.endswith("/sessions/{id}"):
        return one(principal, event)
    if method == "PATCH" and resource.endswith("/sessions/{id}"):
        return set_doctors(principal, event)
    if method == "POST" and resource.endswith("/sessions/{id}/tickets"):
        return issue(principal, event)
    if method == "GET" and resource.endswith("/sessions/{id}/queue"):
        return live_queue(principal, event, people=people)
    if method == "GET" and resource.endswith("/appointments/{id}/ticket"):
        return ticket_outlook(principal, event)
    if method == "POST" and resource.endswith("/sessions/{id}/next"):
        return call_next(principal, event)
    if method == "POST" and resource.endswith("/sessions/{id}/invites"):
        return invite(principal, event)
    if method == "POST" and resource.endswith("/sessions/{id}/close"):
        return close(principal, event)
    if method == "PATCH" and resource.endswith("/sessions/{id}/policy"):
        return set_session_policy(principal, event)
    if method == "PATCH" and resource.endswith("/clinics/{id}/queue-policy"):
        return set_unit_policy(principal, event)
    if method == "GET" and resource.endswith("/clinics/{id}/queue-policy"):
        return read_unit_policy(principal, event)
    return None
