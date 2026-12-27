"""What a booking must be before it can hold time.

A specialist appointment holds a clinician and a start, and it holds them by
locking N consecutive grid units in one transaction (ADR 0004). This module
decides which units a request occupies and refuses a request that may not have
them; the transaction itself is in atria.data.booking.

Two things the appointment type owns are applied here rather than in the form,
because a form can be skipped and this cannot: the notice and advance window a
type may be booked within, and who may book it at all (D-05).

Availability is not checked here. The locks are what stop two patients holding
one unit; whether the clinician works that hour is read from the schedule, by
atria.services.booking.free_time, before any unit is locked.

The clinic is not part of a request. It comes from the chosen clinician's
membership, because the clinic decides which staff scope reaches the record and
a caller supplied value would let a booking be placed outside the caller's own
clinic.
"""

from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass
from decimal import Decimal

from atria.core import lifecycle
from atria.core.errors import Conflict, Invalid

# DynamoDB hands every number back as a Decimal, so a check against int alone
# would refuse the tenant's own configuration.
NUMBERS = (int, float, Decimal)

# Guard SERVER_ASSIGNED_ORDER: the server derives these, so a request that
# supplies one is rejected rather than having the value quietly dropped. clinicId
# is here because it comes from the clinician's membership: a caller that
# believes it chose the clinic has to be told that it did not.
DERIVED_FIELDS = (
    "appointmentId",
    "endAt",
    "state",
    "version",
    "position",
    "bookedByPersonId",
    "clinicId",
)

CHANNELS = ("ONLINE", "WALK_IN", "PHONE", "REFERRAL")

# What staff choose from. ONLINE is set by the system for a patient's own
# booking, never chosen (FR-STF-14).
STAFF_CHANNELS = ("WALK_IN", "PHONE", "REFERRAL")

# A referral is a door into the specialist and procedure lines (D-12).
REFERRAL_LINES = ("SPECIALIST", "PROCEDURE")

CALLBACK = re.compile(r"^\+[1-9]\d{7,14}$")

BOOKABLE_BY = ("PATIENT", "STAFF", "BOTH")

DEFAULT_GRID_UNIT_MINUTES = 10

# A DynamoDB transaction carries at most 100 items, and a booking writes the
# appointment and its first event alongside the locks.
MAX_LOCKED_UNITS = 98


@dataclass(frozen=True, slots=True)
class BookingRequest:
    """A validated request to book a specialist appointment."""

    patient_profile_id: str
    appointment_type_id: str
    clinician_profile_id: str
    start_at: dt.datetime
    channel: str
    referral_id: str | None = None
    care_context_id: str | None = None
    reason: str | None = None
    callback_phone: str | None = None
    """PHONE: the number to call back on (FR-STF-14)."""
    referral: dict[str, str] | None = None
    """REFERRAL: referringFacility, referringClinicianName, referralNote."""


@dataclass(frozen=True, slots=True)
class Occupancy:
    """The time an appointment takes, and the time it holds.

    They are not the same: endAt comes from the type's durationUnits and is
    what the patient is told, while the locked units also cover the buffer the
    type holds after it, so the next booking cannot start inside the turnaround.
    held_until is where those locks stop, which is end_at plus that buffer.
    """

    start_at: dt.datetime
    end_at: dt.datetime
    held_until: dt.datetime
    units: tuple[str, ...]


def instant(value: dt.datetime) -> str:
    """The wire and key form of an instant. Always UTC, always to the second."""
    return value.astimezone(dt.UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_instant(value: object, *, name: str) -> dt.datetime:
    """Read an ISO 8601 instant that carries an offset."""
    if not isinstance(value, str) or not value.strip():
        raise Invalid(f"{name} is required, as an ISO 8601 instant")
    try:
        parsed = dt.datetime.fromisoformat(value.strip())
    except ValueError as exc:
        raise Invalid(f"{name} is not a valid ISO 8601 instant") from exc
    if parsed.tzinfo is None:
        # A local time would be read as UTC and silently book the wrong hour.
        raise Invalid(f"{name} must carry a UTC offset, for example 2026-03-04T08:00:00Z")
    return parsed.astimezone(dt.UTC)


def grid_unit_minutes(tenant: dict[str, object]) -> int:
    """The tenant's calendar resolution (D-04)."""
    value = tenant.get("gridUnitMinutes", DEFAULT_GRID_UNIT_MINUTES)
    if isinstance(value, bool) or not isinstance(value, NUMBERS):
        raise Invalid("the tenant's gridUnitMinutes is not a number")
    minutes = int(value)
    if minutes <= 0 or 60 % minutes:
        # The grid has to divide an hour, or unit boundaries drift across the day.
        raise Invalid("the tenant's gridUnitMinutes must divide an hour")
    return minutes


def occupancy(
    start_at: dt.datetime,
    *,
    duration_units: int,
    buffer_units: int,
    minutes: int,
) -> Occupancy:
    """Which units a booking occupies, and when the patient is seen until."""
    if duration_units <= 0:
        raise Invalid("this appointment type carries no duration, so it cannot hold a slot")
    held = duration_units + max(0, buffer_units)
    if held > MAX_LOCKED_UNITS:
        raise Invalid(
            "this appointment type is too long to book in one transaction",
            detail={"units": held, "maximum": MAX_LOCKED_UNITS},
        )
    step = dt.timedelta(minutes=minutes)
    return Occupancy(
        start_at=start_at,
        end_at=start_at + step * duration_units,
        held_until=start_at + step * held,
        units=tuple(instant(start_at + step * n) for n in range(held)),
    )


def require_on_grid(start_at: dt.datetime, *, minutes: int) -> None:
    """A start that is not on a unit boundary would half occupy two units."""
    if start_at.second or start_at.microsecond or (start_at.hour * 60 + start_at.minute) % minutes:
        raise Invalid(
            "startAt must fall on a grid unit boundary",
            detail={"gridUnitMinutes": minutes},
        )


def require_bookable(
    appointment_type: dict[str, object],
    *,
    by_patient: bool,
    now: dt.datetime,
    start_at: dt.datetime,
) -> None:
    """Apply the window and the audience the appointment type sets (D-05)."""
    if not appointment_type.get("active", True):
        raise Invalid("that appointment type is not currently offered")

    bookable_by = str(appointment_type.get("bookableBy", "BOTH")).upper()
    if bookable_by not in BOOKABLE_BY:
        raise Invalid("that appointment type has no valid bookableBy setting")
    if by_patient and bookable_by == "STAFF":
        # A procedure is sized and placed by staff, never self booked (ADR 0005).
        raise Invalid("that appointment type is booked by staff, not by a patient")
    if not by_patient and bookable_by == "PATIENT":
        raise Invalid("that appointment type is booked by the patient")

    notice = _whole(appointment_type.get("minNoticeMinutes"), name="minNoticeMinutes")
    if notice and start_at < now + dt.timedelta(minutes=notice):
        raise Invalid(
            "that start is sooner than the appointment type allows",
            detail={"minNoticeMinutes": notice},
        )

    advance = _whole(appointment_type.get("maxAdvanceDays"), name="maxAdvanceDays")
    if advance and start_at > now + dt.timedelta(days=advance):
        raise Invalid(
            "that start is further ahead than the appointment type allows",
            detail={"maxAdvanceDays": advance},
        )


def require_offered(appointment_type: dict[str, object], clinic_id: str) -> None:
    """What may be booked with a clinician of this unit.

    A type limited to some units is booked only there (FR-ADM-06). A general
    consultation is a place in the unit's queue, seen by whoever is free, so it
    is never booked with a named clinician (FR-BKG-11, ADR 0002).
    """
    if appointment_type.get("serviceLine") == "GENERAL":
        raise Invalid("a general consultation is a place in the queue, not a time with a doctor")
    offered = appointment_type.get("clinicIds")
    if offered and clinic_id not in offered:  # type: ignore[operator]
        raise Invalid("that appointment type is not offered at this clinician's unit")


# FR-TEN-04: over the threshold, a patient books only this close to the visit.
STRIKE_HORIZON = dt.timedelta(hours=24)


def require_within_strikes(
    tenant: dict[str, object], *, no_shows: int, now: dt.datetime, start_at: dt.datetime
) -> None:
    """A patient over the tenant's no-show threshold books only within 24 hours.

    Off unless the tenant set a threshold. Never a lock-out: a visit in the
    next 24 hours can always be booked, and the refusal says why (D-07).
    """
    threshold = _whole(tenant.get("noShowStrikeThreshold"), name="noShowStrikeThreshold")
    if not threshold or no_shows < threshold:
        return
    if start_at > now + STRIKE_HORIZON:
        days = _whole(tenant.get("noShowStrikeWindowDays"), name="noShowStrikeWindowDays") or 180
        raise Invalid(
            f"after {no_shows} missed visits in {days} days, visits can be booked up to 24 hours"
            " ahead. The desk can book further ahead for you.",
            detail={
                "rule": "MISSED_VISITS",
                "noShows": no_shows,
                "threshold": threshold,
                "days": days,
                "bookWithinHours": 24,
            },
        )


CANCELLED_BY = ("PATIENT", "CLINIC")

# What the outcome entitles the patient to. Recorded, never settled: no money
# moves until a payment provider arrives (ADR 0007).
ENTITLEMENTS = {
    "CANCELLED_IN_WINDOW": "FULL",
    "CANCELLED_LATE": "PARTIAL",
    "LEFT_UNSEEN": "FULL",
    "CLINIC_CANCELLED": "FULL",
}


@dataclass(frozen=True, slots=True)
class Cancellation:
    """Why an appointment ended, and what the patient is owed for it."""

    state: str
    outcome: str
    entitlement: str


def cancellation(
    *,
    cancelled_by: str,
    start_at: dt.datetime,
    now: dt.datetime,
    cancellation_window_minutes: int,
    disrupted: bool = False,
) -> Cancellation:
    """Which terminal state a cancellation lands in, and the entitlement band.

    A clinic cancellation is always FULL, because the clinic caused it. A
    patient cancellation is FULL inside the type's notice window and PARTIAL
    after it, which is the only thing that window decides (D-07). A visit whose
    clinician went away is never late, however close it is: the notice asked the
    patient to choose a new time or to cancel at no cost (ADR 0003).

    The band is computed and recorded on the event. Writing a fee ledger entry
    and settling it belong with the money, which is later work.
    """
    if cancelled_by not in CANCELLED_BY:
        raise Invalid("unknown cancelledBy", detail={"allowed": list(CANCELLED_BY)})
    if cancelled_by == "CLINIC":
        return Cancellation(
            state="CLINIC_CANCELLED",
            outcome="CLINIC_CANCELLED",
            entitlement=ENTITLEMENTS["CLINIC_CANCELLED"],
        )
    window = dt.timedelta(minutes=max(0, cancellation_window_minutes))
    late = not disrupted and now > start_at - window
    outcome = "CANCELLED_LATE" if late else "CANCELLED_IN_WINDOW"
    return Cancellation(
        state="PATIENT_CANCELLED", outcome=outcome, entitlement=ENTITLEMENTS[outcome]
    )


def left_unseen() -> Cancellation:
    """They came, waited and went before anyone saw them (ADR 0033).

    Called off by the patient, but never late: they were here on time, and it
    is the wait that sent them away.
    """
    return Cancellation(
        state="PATIENT_CANCELLED", outcome="LEFT_UNSEEN", entitlement=ENTITLEMENTS["LEFT_UNSEEN"]
    )


def require_not_started(appointment: dict[str, object], *, now: dt.datetime, action: str) -> None:
    """A visit is changed before it, by its patient or by staff (ADR 0027).

    Once it has started, whether they came is for the desk to record. A
    place in the queue is still theirs to give up until its arrival window has
    passed. One whose clinician went away has no time that could have started.
    """
    if appointment.get("state") == "DISRUPTED":
        return
    ends_on = "endAt" if appointment.get("sessionId") else "startAt"
    if now >= parse_instant(appointment.get(ends_on), name=ends_on):
        raise Conflict(
            f"that visit has already started, so it can no longer be {action}",
            detail={"rule": "VISIT_STARTED"},
        )


def callback_number(body: dict[str, object]) -> str:
    """The number a phone booking leaves, for a visit or a place in the queue (FR-STF-14)."""
    given = (_text(body, "callbackPhone") or "").replace(" ", "")
    if not CALLBACK.match(given):
        raise Invalid("a phone booking needs the number to call back on, as +237...")
    return given


def validate(
    body: dict[str, object], *, by_patient: bool, own_patient_profile_id: str | None
) -> BookingRequest:
    """Turn a request body into a BookingRequest, or raise Invalid.

    A patient books for themselves and nobody else, so the patient profile is
    taken from the caller rather than from the body when the caller is a patient.
    """
    supplied = [name for name in DERIVED_FIELDS if name in body]
    if supplied:
        raise Invalid(
            "those fields are set by the server and cannot be supplied",
            detail={"fields": supplied},
        )

    if by_patient:
        if own_patient_profile_id is None:
            raise Invalid("this account holds no patient profile")
        patient_profile_id = own_patient_profile_id
    else:
        patient_profile_id = _required(body, "patientProfileId")

    callback_phone: str | None = None
    referral: dict[str, str] | None = None
    if by_patient:
        # A patient's own booking is ONLINE whatever the client says.
        channel = "ONLINE"
    else:
        channel = (_text(body, "channel") or "").upper()
        if channel not in STAFF_CHANNELS:
            raise Invalid(
                "say how the patient reached the desk",
                detail={"allowed": list(STAFF_CHANNELS)},
            )
        if channel == "PHONE":
            callback_phone = callback_number(body)
        if channel == "REFERRAL":
            facility = _text(body, "referringFacility")
            if not facility:
                raise Invalid("a referral needs the referring facility")
            note = _text(body, "referralNote") or ""
            if len(note) > 500 or len(facility) > 120:
                raise Invalid("the referral facility or note is too long")
            referral = {
                "referringFacility": facility,
                "referringClinicianName": (_text(body, "referringClinicianName") or "")[:120],
                "referralNote": note,
            }

    return BookingRequest(
        patient_profile_id=patient_profile_id,
        appointment_type_id=_required(body, "appointmentTypeId"),
        clinician_profile_id=_required(body, "clinicianProfileId"),
        start_at=parse_instant(body.get("startAt"), name="startAt"),
        channel=channel,
        referral_id=_text(body, "referralId"),
        care_context_id=_text(body, "careContextId"),
        reason=_text(body, "reason"),
        callback_phone=callback_phone,
        referral=referral,
    )


def _text(body: dict[str, object], name: str) -> str | None:
    value = body.get(name)
    if value is None:
        return None
    if not isinstance(value, str):
        raise Invalid(f"{name} must be text")
    return value.strip() or None


def _required(body: dict[str, object], name: str) -> str:
    text = _text(body, name)
    if text is None:
        raise Invalid(f"{name} is required")
    return text


def _whole(value: object, *, name: str) -> int:
    if value is None:
        return 0
    if isinstance(value, bool) or not isinstance(value, NUMBERS):
        raise Invalid(f"{name} is not a number")
    return int(value)


# ---------------------------------------------------------------- lifecycle
# The moves after booking (FR-VIS-05 to FR-VIS-08, FR-STF-04, FR-STF-05). The
# lifecycle spec says which moves exist; these say when and with what.

# An appointment still scheduled this long after its end is proposed to staff
# as a no-show. Through the rest of its day it is only proposed: a patient seen
# late but not checked in can still be recorded as arrived (FR-STF-05). Once
# the day is over the hourly closing job records it (services/booking/closing).
NO_SHOW_GRACE = dt.timedelta(minutes=30)

# Whoever moves an appointment, and so what the patient is owed for the move.
# The patient moving their own visit owes nothing either way; the clinic moving
# it records CLINIC_RESCHEDULED, whose entitlement is NONE (FR-MSR-06).
RESCHEDULED_BY = ("PATIENT", "CLINIC")


@dataclass(frozen=True, slots=True)
class RescheduleRequest:
    """A validated request to move an appointment."""

    start_at: dt.datetime
    clinician_profile_id: str | None
    reason: str | None


def reschedule_request(body: dict[str, object]) -> RescheduleRequest:
    """Turn a reschedule body into a request, or raise Invalid.

    Only the time and, for staff, the clinician can change. The type, the
    patient and the clinic stay what they were: a different visit is a new
    booking, not a move.
    """
    unknown = sorted(set(body) - {"startAt", "clinicianProfileId", "reason"})
    if unknown:
        raise Invalid("those fields cannot be changed by a reschedule", detail={"fields": unknown})
    return RescheduleRequest(
        start_at=parse_instant(body.get("startAt"), name="startAt"),
        clinician_profile_id=_text(body, "clinicianProfileId"),
        reason=_text(body, "reason"),
    )


def require_reason(reason: str | None, *, by_staff: bool, action: str) -> str | None:
    """Staff say why they cancel or move a visit, every time (FR-VIS-05).

    The reason is typed, never chosen from a prefilled default, because a reason
    nobody wrote is not a reason. A patient may give one but need not.
    """
    text = (reason or "").strip() or None
    if by_staff and text is None:
        raise Invalid(f"a reason is required to {action} a visit on the patient's behalf")
    if text is not None and len(text) > 500:
        raise Invalid("the reason is longer than 500 characters")
    return text


def no_show_due(appointment: dict[str, object], *, now: dt.datetime) -> bool:
    """True when staff should be asked whether this patient came (FR-STF-05)."""
    if not lifecycle.is_scheduled(str(appointment.get("state", ""))):
        return False
    end_at = parse_instant(appointment.get("endAt"), name="endAt")
    return now >= end_at + NO_SHOW_GRACE


def require_no_show_due(appointment: dict[str, object], *, now: dt.datetime) -> None:
    """A no-show can only be recorded once the grace after the end has passed."""
    if not no_show_due(appointment, now=now):
        end_at = parse_instant(appointment.get("endAt"), name="endAt")
        raise Invalid(
            "it is too early to record a no-show",
            detail={"from": instant(end_at + NO_SHOW_GRACE)},
        )
