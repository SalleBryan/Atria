"""Whether a visit may hold a time, asked again when it is booked or moved.

The free search (directory/clinicians.py) already leaves out the hours a
clinician does not work and the time taken away from them, but a page can stay
open while the desk marks a clinician away. The locks stop two patients
holding one unit; these checks stop a patient holding a unit nobody will be
there for (FR-DIR-03, FR-DIR-05), and one patient holding two clinicians at
once (FR-BKG-06). Every refusal is a 409, so a client offers other times.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from atria.core import booking as rules
from atria.core import schedule
from atria.core.errors import Conflict
from atria.data.availability import Availability
from atria.data.booking import Booking

# What a client reads to tell one refusal from another.
NOT_WORKING = "CLINICIAN_NOT_WORKING"
ALREADY_BOOKED = "PATIENT_HAS_VISIT"

# The states in which a visit really holds the patient's time. One that needs a
# new time holds none: nobody is there for it.
HOLDS_THE_PATIENT = ("BOOKED", "CONFIRMED", "RESCHEDULED", "ARRIVED", "IN_CONSULTATION")

# A visit is found by its start, so one that began earlier is looked for this
# far back. No visit lasts longer: one transaction holds at most 98 units.
LONGEST_VISIT = dt.timedelta(days=1)


def require_working(
    data: Booking,
    *,
    tenant_id: str,
    clinician_id: str,
    clinic_id: str,
    occupancy: rules.Occupancy,
) -> None:
    """Refuse a time the clinician does not work, or that was taken away."""
    zone = data.zone(tenant_id)
    day = occupancy.start_at.astimezone(zone).date()
    clinic = data.clinic(tenant_id, clinic_id)
    window = schedule.working_window(
        Availability(data.repository).hours(tenant_id, clinician_id),
        clinic.get("openingHours"),
        day,
        zone=zone,
        holidays=data.holidays(tenant_id, clinic),
    )
    blocked = schedule.blocked_windows(data.exceptions(tenant_id, clinician_id), day, zone=zone)
    if schedule.holds(window, blocked, occupancy.start_at, occupancy.held_until):
        return
    raise Conflict(
        "that time is no longer free",
        detail={
            "rule": NOT_WORKING,
            "clinicianProfileId": clinician_id,
            "startAt": rules.instant(occupancy.start_at),
        },
    )


def require_patient_free(
    data: Booking,
    *,
    tenant_id: str,
    patient_profile_id: str,
    occupancy: rules.Occupancy,
    moving: str | None = None,
) -> None:
    """Refuse a time the patient already spends with another clinician.

    A place in the queue does not refuse one: its arrival window moves with
    the queue, so it is not a time the patient is sure to be busy.
    """
    around = data.appointments_for_patient(
        tenant_id,
        patient_profile_id,
        since=rules.instant(occupancy.start_at - LONGEST_VISIT),
        until=rules.instant(occupancy.end_at),
    )
    clash = next((a for a in around if _clashes(a, occupancy, moving)), None)
    if clash is None:
        return
    raise Conflict(
        "the patient already has a visit at that time",
        detail={
            "rule": ALREADY_BOOKED,
            "startAt": str(clash["startAt"]),
            "endAt": str(clash["endAt"]),
            "reference": str(clash.get("reference") or ""),
        },
    )


def _clashes(visit: dict[str, Any], occupancy: rules.Occupancy, moving: str | None) -> bool:
    if visit.get("sessionId") or visit.get("appointmentId") == moving:
        return False
    if visit.get("state") not in HOLDS_THE_PATIENT or not visit.get("endAt"):
        return False
    starts = rules.parse_instant(visit["startAt"], name="startAt")
    ends = rules.parse_instant(visit["endAt"], name="endAt")
    return starts < occupancy.end_at and ends > occupancy.start_at
