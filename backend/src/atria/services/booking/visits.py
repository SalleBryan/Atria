"""What happens to an appointment after it is booked.

    POST /appointments/{id}/reschedule   move it to another time (FR-VIS-07)
    POST /appointments/{id}/confirm      the patient confirms they will come
    POST /appointments/{id}/arrive       the desk records arrival (FR-STF-04)
    POST /appointments/{id}/start        the clinician starts the consultation
    POST /appointments/{id}/complete     the clinician closes it
    POST /appointments/{id}/no-show      staff record that nobody came (FR-STF-05)
    POST /appointments/{id}/undo         a wrong arrival or no-show is taken back
    POST /appointments/{id}/left         the patient was here and left unseen
    POST /appointments/{id}/urgent       the desk marks a queue place urgent (ADR 0022)

Which moves exist comes from the lifecycle spec (atria_spec.lifecycle), and
who may make them from the permission matrix. What this module adds is the
when: a no-show only after the grace, a reschedule only into free time that
the type allows, and a reason from staff whenever they act on the patient's
behalf (FR-VIS-05).

Starting and closing a consultation are the clinician's own acts. The matrix
has no permission of their own for them, so they need appointment.check_in in
scope and the caller to be a clinician or a unit manager: the front desk
records arrival, it does not open a consultation.
"""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools import Logger

from atria.core import booking as rules
from atria.core import permissions, queue
from atria.core.errors import Conflict, Forbidden, Invalid
from atria.core.principal import Principal
from atria.data import keys
from atria.data.ledger import CLOSING, Ledger
from atria.http import requests
from atria.http.views import appointment_view
from atria.services.booking import free_time
from atria.services.booking import queue as queue_service
from atria.services.booking.appointments import (
    booking,
    flag_self_benefit,
    near_own_visit,
    no_shows,
    place_given_back,
    role_used,
    subject_of,
)

logger = Logger(service="atria-booking")

CONSULTING_ROLES = ("CLINICIAN", "CLINIC_MANAGER")

# What can be taken back: the step it is written as, the stamp it clears, and
# the permission that recorded it.
UNDOABLE = {
    "ARRIVED": ("ARRIVAL_UNDONE", "arrivedAt", "appointment.check_in"),
    "NO_SHOW": ("NO_SHOW_UNDONE", "noShowAt", "appointment.mark_no_show"),
}

LEFT_REASON = "Left before being seen."


def _load(
    principal: Principal, event: dict[str, Any], permission: str
) -> tuple[Principal, dict[str, Any]]:
    """The appointment in the path, and the caller as the matrix sees them for it."""
    appointment_id = requests.path_parameter(event, "id")
    appointment = booking().appointment(principal.tenant_id, appointment_id)
    subject = subject_of(appointment)
    caller = permissions.effective_principal(principal, subject)
    permissions.require(caller, permission, subject)
    return caller, appointment


def _body(event: dict[str, Any]) -> dict[str, Any]:
    return requests.json_body(event) if event.get("body") else {}


def _moved(
    caller: Principal,
    appointment: dict[str, Any],
    *,
    to_state: str,
    kind: str,
    permission: str,
    stamp: str,
    reason: str | None = None,
) -> dict[str, Any]:
    data = booking()
    also = []
    if to_state in CLOSING:
        # FR-MSR-05: a visit that closes writes its ledger entry with the closure.
        also.append(
            Ledger(data.repository).entry_for(
                tenant_id=caller.tenant_id,
                appointment=appointment,
                outcome=CLOSING[to_state],
                occurred_at=rules.instant(data.now()),
                zone=data.zone(caller.tenant_id),
            )
        )
    moved, _event = data.move(
        tenant_id=caller.tenant_id,
        appointment=appointment,
        to_state=to_state,
        kind=kind,
        actor_person_id=caller.person_id,
        actor_role=role_used(caller, permission),
        reason=reason,
        fields={stamp: rules.instant(data.now())},
        also=also,
    )
    logger.info(
        "appointment moved",
        extra={"appointmentId": appointment["appointmentId"], "state": to_state},
    )
    return appointment_view(moved)


def urgent(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The desk marks a queue place urgent, or clears the mark (ADR 0022, rule R6).

    Only the receptionist may (queue.mark_urgent). An urgent place outranks
    position and costs nobody a bypass. A reason is required to mark one and is
    kept with who marked it and when; the route is audited like any change to a
    patient's appointment.
    """
    caller, appointment = _load(principal, event, "queue.mark_urgent")
    if not appointment.get("sessionId"):
        raise Invalid("only a place in the general queue can be marked urgent")
    if appointment.get("state") not in (*queue.WAITING, "ARRIVED"):
        raise Conflict("that place is no longer waiting")
    body = _body(event)
    flag = body.get("urgent", True)
    if not isinstance(flag, bool):
        raise Invalid("urgent must be true or false")
    data = booking()
    if flag:
        reason = str(body.get("reason") or "").strip()
        if not reason:
            raise Invalid("say why this patient is urgent")
        fields: dict[str, Any] = {
            "urgent": True,
            "urgentReason": reason[:200],
            "urgentAt": rules.instant(data.now()),
            "urgentBy": caller.person_id,
        }
    else:
        fields = {"urgent": False}
    changed = data.repository.update_existing(
        keys.appointment(caller.tenant_id, str(appointment["appointmentId"])),
        set_values=fields,
        what="appointment",
    )
    return {**appointment_view(changed), "urgent": bool(changed.get("urgent"))}


def reschedule(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """Move a visit to a free time, keeping its reference (FR-VIS-07)."""
    caller, appointment = _load(principal, event, "appointment.reschedule")
    if appointment.get("sessionId") or not appointment.get("clinicianProfileId"):
        # A place in the queue or a request holds no time of its own to move.
        raise Invalid("a queue place or a request is not moved; give it up and take another")
    body = _body(event)
    by_staff = caller.is_staff

    rescheduled_by = "PATIENT"
    if by_staff:
        # As with a cancellation, staff say whose move it is, because a clinic
        # move is recorded against the clinic (FR-MSR-06).
        rescheduled_by = str(body.pop("rescheduledBy", "") or "").upper()
        if rescheduled_by not in rules.RESCHEDULED_BY:
            raise Invalid(
                "rescheduledBy is required, because what the patient is owed depends on it",
                detail={"allowed": list(rules.RESCHEDULED_BY)},
            )
    request = rules.reschedule_request(body)
    reason = rules.require_reason(request.reason, by_staff=by_staff, action="move")

    data = booking()
    tenant_id = caller.tenant_id
    clinician_id = request.clinician_profile_id or str(appointment["clinicianProfileId"])
    if not by_staff and clinician_id != appointment["clinicianProfileId"]:
        raise Invalid("a patient moves the time; to see someone else, book a new visit")

    membership = data.bookable_clinician(tenant_id, clinician_id)
    clinic_id = str(membership["clinicId"])
    moved_subject = permissions.Subject(
        tenant_id=tenant_id,
        patient_profile_id=appointment.get("patientProfileId"),
        clinician_profile_id=clinician_id,
        clinic_id=clinic_id,
    )
    # The new place has to be inside the caller's scope as much as the old one.
    permissions.require(caller, "appointment.reschedule", moved_subject)

    now = data.now()
    rules.require_not_started(appointment, now=now, action="moved")
    if request.start_at <= now:
        raise Invalid("a visit can only be moved to a time still to come")
    appointment_type = data.appointment_type(tenant_id, str(appointment["appointmentTypeId"]))
    tenant = data.tenant(tenant_id)
    minutes = rules.grid_unit_minutes(tenant)
    rules.require_on_grid(request.start_at, minutes=minutes)
    rules.require_offered(appointment_type, clinic_id)
    if not by_staff and appointment.get("state") != "DISRUPTED":
        # Booking tomorrow and moving it to next month would walk round the
        # limit (FR-TEN-04). A time the hospital took away is not their doing.
        rules.require_within_strikes(
            tenant,
            no_shows=no_shows(data, tenant_id, str(appointment["patientProfileId"]), tenant),
            now=now,
            start_at=request.start_at,
        )
    rules.require_bookable(
        appointment_type, by_patient=not by_staff, now=now, start_at=request.start_at
    )
    occupancy = rules.occupancy(
        request.start_at,
        duration_units=int(appointment_type.get("durationUnits") or 0),
        buffer_units=int(appointment_type.get("bufferUnits") or 0),
        minutes=minutes,
    )

    free_time.require_working(
        data,
        tenant_id=tenant_id,
        clinician_id=clinician_id,
        clinic_id=clinic_id,
        occupancy=occupancy,
    )
    free_time.require_patient_free(
        data,
        tenant_id=tenant_id,
        patient_profile_id=str(appointment["patientProfileId"]),
        occupancy=occupancy,
        moving=str(appointment["appointmentId"]),
    )

    later = request.start_at > rules.parse_instant(appointment["startAt"], name="startAt")
    if (
        by_staff
        and later
        and not caller.has_role("CLINIC_MANAGER")
        and near_own_visit(caller, appointment, data)
    ):
        # Guard NO_SELF_BENEFITING_RESCHEDULE (FR-STF-12): moving someone later
        # could free time near the actor's own visit, so a manager decides.
        raise Forbidden(
            "you hold a visit with this clinician near this time, so you cannot move this"
            " patient later. A unit manager can make this change.",
            detail={"rule": "NO_SELF_BENEFITING_RESCHEDULE"},
        )
    flag_self_benefit(caller, appointment, data)
    moved, _event = data.reschedule(
        tenant_id=tenant_id,
        appointment=appointment,
        clinician_profile_id=clinician_id,
        clinic_id=clinic_id,
        occupancy=occupancy,
        rescheduled_by=rescheduled_by,
        actor_person_id=caller.person_id,
        actor_role=role_used(caller, "appointment.reschedule"),
        reason=reason,
        minutes=minutes,
        local_day=occupancy.start_at.astimezone(data.zone(tenant_id)).date().isoformat(),
    )
    logger.info(
        "appointment rescheduled",
        extra={"appointmentId": appointment["appointmentId"], "by": rescheduled_by},
    )
    return appointment_view(moved)


def confirm(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The patient says they will come. Only the patient can (lifecycle: patient confirms)."""
    caller, appointment = _load(principal, event, "appointment.read")
    if caller.is_staff:
        raise Forbidden("only the patient can confirm their own visit")
    return _moved(
        caller,
        appointment,
        to_state="CONFIRMED",
        kind="CONFIRMED",
        permission="appointment.read",
        stamp="confirmedAt",
    )


def arrive(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The desk records that the patient is here (FR-STF-04)."""
    caller, appointment = _load(principal, event, "appointment.check_in")
    data = booking()
    zone = data.zone(caller.tenant_id)
    day = rules.parse_instant(appointment["startAt"], name="startAt").astimezone(zone).date()
    if day != data.now().astimezone(zone).date():
        # An arrival on another day would put them in a line they are not in.
        raise Conflict(
            "that visit is not today", detail={"rule": "NOT_TODAY", "date": day.isoformat()}
        )
    if appointment.get("sessionId"):
        session = queue_service.sessions().session(caller.tenant_id, str(appointment["sessionId"]))
        if session.get("status") == "CLOSED":
            # Nobody calls from a closed session: they would wait for nothing.
            raise Conflict(
                "that session has closed; give them a place in the next one",
                detail={"rule": "SESSION_CLOSED"},
            )
    return _moved(
        caller,
        appointment,
        to_state="ARRIVED",
        kind="ARRIVED",
        permission="appointment.check_in",
        stamp="arrivedAt",
    )


def _consulting(caller: Principal) -> None:
    if not any(caller.has_role(role) for role in CONSULTING_ROLES):
        raise Forbidden("a consultation is opened and closed by a clinician")


def _own_patient(caller: Principal, appointment: dict[str, Any]) -> None:
    """A visit is opened and closed by the clinician it names, or by the unit's manager.

    Closing one is for good and writes its fee entry, so a tap on the wrong
    card must not end a colleague's visit.
    """
    if caller.has_role("CLINIC_MANAGER"):
        return
    if appointment.get("clinicianProfileId") != caller.staff_id:
        raise Forbidden(
            "that patient is with another clinician", detail={"rule": "ANOTHER_CLINICIANS_VISIT"}
        )


def start(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The clinician calls the patient in: here, and with nobody else (ADR 0028)."""
    caller, appointment = _load(principal, event, "appointment.check_in")
    _consulting(caller)
    if appointment.get("sessionId"):
        # The queue's call names the doctor and keeps the order (ADR 0022).
        raise Conflict(
            "a place in the queue is called from the queue", detail={"rule": "CALLED_FROM_QUEUE"}
        )
    _own_patient(caller, appointment)
    queue_service.require_ready(
        caller.tenant_id, str(appointment["clinicId"]), str(appointment["clinicianProfileId"])
    )
    return _moved(
        caller,
        appointment,
        to_state="IN_CONSULTATION",
        kind="CONSULTATION_STARTED",
        permission="appointment.check_in",
        stamp="consultationStartedAt",
    )


def complete(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The clinician closes the consultation."""
    caller, appointment = _load(principal, event, "appointment.check_in")
    _consulting(caller)
    _own_patient(caller, appointment)
    return _moved(
        caller,
        appointment,
        to_state="COMPLETED",
        kind="COMPLETED",
        permission="appointment.check_in",
        stamp="completedAt",
    )


def no_show(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """Staff confirm that nobody came, once the grace after the end has passed (FR-STF-05)."""
    caller, appointment = _load(principal, event, "appointment.mark_no_show")
    rules.require_no_show_due(appointment, now=booking().now())
    return _moved(
        caller,
        appointment,
        to_state="NO_SHOW",
        kind="NO_SHOW",
        permission="appointment.mark_no_show",
        stamp="noShowAt",
    )


def undo(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """Take back an arrival or a no-show recorded by mistake (ADR 0033).

    On the day of the visit only, with a reason, by whoever may record it. The
    visit goes back to the state it had; what was recorded stays in its history
    with the undoing after it. A no-show takes its fee entry and its strike
    with it, in the same transaction.
    """
    caller, appointment = _load(principal, event, "appointment.check_in")
    data = booking()
    was = str(appointment.get("state"))
    if was not in UNDOABLE:
        raise Conflict(
            "only an arrival or a no-show can be undone", detail={"rule": "NOTHING_TO_UNDO"}
        )
    kind, stamp, permission = UNDOABLE[was]
    permissions.require(caller, permission, subject_of(appointment))
    zone = data.zone(caller.tenant_id)
    day = rules.parse_instant(appointment["startAt"], name="startAt").astimezone(zone).date()
    if day != data.now().astimezone(zone).date():
        raise Conflict(
            "that can only be undone on the day of the visit",
            detail={"rule": "UNDO_SAME_DAY", "date": day.isoformat()},
        )
    if was == "NO_SHOW" and appointment.get("sessionId"):
        session = queue_service.sessions().session(caller.tenant_id, str(appointment["sessionId"]))
        if session.get("status") == "CLOSED":
            # There is no line left to put them back in.
            raise Conflict(
                "that session has closed; give them a place in the next one",
                detail={"rule": "SESSION_CLOSED"},
            )
    reason = rules.require_reason(
        str(_body(event).get("reason") or ""), by_staff=True, action="change"
    )
    appointment_id = str(appointment["appointmentId"])
    recorded = [e for e in data.events(caller.tenant_id, appointment_id) if e.get("toState") == was]
    before = str(recorded[-1].get("fromState") or "BOOKED") if recorded else "BOOKED"
    flag_self_benefit(caller, appointment, data)
    moved, _event = data.move(
        tenant_id=caller.tenant_id,
        appointment=appointment,
        to_state=before,
        kind=kind,
        actor_person_id=caller.person_id,
        actor_role=role_used(caller, permission),
        reason=reason,
        fields={stamp: None},
        without=[keys.fee_ledger_entry(caller.tenant_id, appointment_id)] if was in CLOSING else (),
    )
    logger.info("undone", extra={"appointmentId": appointment_id, "from": was, "to": before})
    return appointment_view(moved)


def left(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """The patient was here and went before anyone saw them (ADR 0033).

    Recorded as called off by the patient, with the whole refund: they came,
    and it was the wait that sent them away. The desk records it while they
    wait. Once they are called, only whoever called them knows they did not
    come in, so it is for that clinician or the unit's manager. No day limit:
    a visit left open for days still has to be closed truthfully.
    """
    caller, appointment = _load(principal, event, "appointment.check_in")
    data = booking()
    if appointment.get("state") == "IN_CONSULTATION":
        _consulting(caller)
        _own_patient(caller, appointment)
    elif appointment.get("state") != "ARRIVED":
        raise Conflict("only a patient who is here can have left", detail={"rule": "NOT_HERE"})
    flag_self_benefit(caller, appointment, data)
    decided = rules.left_unseen()
    entry = Ledger(data.repository).entry_for(
        tenant_id=caller.tenant_id,
        appointment=appointment,
        outcome=decided.outcome,
        occurred_at=rules.instant(data.now()),
        zone=data.zone(caller.tenant_id),
    )
    cancelled, _event = data.cancel(
        tenant_id=caller.tenant_id,
        appointment=appointment,
        cancellation=decided,
        actor_person_id=caller.person_id,
        actor_role=role_used(caller, "appointment.check_in"),
        reason=LEFT_REASON,
        minutes=rules.grid_unit_minutes(data.tenant(caller.tenant_id)),
        kind="LEFT_UNSEEN",
        also=[entry],
    )
    place_given_back(caller.tenant_id, appointment)
    return {**appointment_view(cancelled), "entitlement": decided.entitlement}


def _requeued(action: Any) -> Any:
    """Run a visit step, then move the session's waiting windows to the new pace."""

    def run(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
        done: dict[str, Any] = action(principal, event)
        if done.get("sessionId"):
            from atria.services.booking import queue

            queue.recalculate(principal.tenant_id, str(done["sessionId"]))
        return done

    run.__name__ = getattr(action, "__name__", "action")
    return run


ACTIONS = {
    "reschedule": reschedule,
    "confirm": confirm,
    "arrive": _requeued(arrive),
    "start": _requeued(start),
    "complete": _requeued(complete),
    "no-show": _requeued(no_show),
    "undo": _requeued(undo),
    "left": left,
    "urgent": urgent,
    "invite-reply": queue_service.reply_invite,
}
