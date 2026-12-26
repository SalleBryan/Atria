"""Appointment, slot lock and appointment event records.

The whole point of this module is one transaction. A specialist appointment of
N grid units writes N slot lock items, the appointment and its first event
together, every one of them conditional on not already existing (ADR 0004). Two
patients racing for the same minute therefore produce one booking and one 409,
and never two appointments or a lock without the appointment it belongs to.

The locks carry a TTL set just past the last unit they hold. A lock is
meaningless once the time it guards has passed, so expiring them keeps the
table from growing a row per booked minute forever.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Sequence
from typing import Any
from zoneinfo import ZoneInfo

from atria.core import booking as rules
from atria.core import lifecycle, schedule
from atria.core.errors import Conflict, Invalid
from atria.data import keys
from atria.data.people import new_id
from atria.data.repository import Item, Repository

# Statuses a clinician may be booked in. A suspended or ended membership is
# refused: the account cannot be seen by a patient, so it cannot be given one.
BOOKABLE_STATUSES = ("INVITED", "ACTIVE")

# A visit the patient is still expecting, whether or not it needs a new time.
AHEAD_STATES = ("BOOKED", "CONFIRMED", "RESCHEDULED", "DISRUPTED")
# As far as a visit can be booked, and room to spare.
AHEAD_DAYS = 400

PATIENT_INDEX = "PatientIndex"
CLINICIAN_INDEX = "ClinicianIndex"
CLINIC_DAY_INDEX = "ClinicDayIndex"

# What a patient is shown of their own past by default. Records are retained
# for ten years and shown for five (ADR 0008, subject to OI-12), so the
# horizon is a view concern and never a deletion.
HISTORY_YEARS = 5

# Far enough ahead to cover anything a booking window allows.
FUTURE_YEARS = 2

# Long enough that a lock outlives any clock skew between the booking and the
# appointment it guards.
LOCK_GRACE = dt.timedelta(hours=6)

# DynamoDB's limit on the items one transaction may touch.
MAX_TRANSACTION = 100


def reference(appointment_id: str) -> str:
    """The reference a patient is given and quotes at the desk (FR-BKG-01).

    Derived from the identifier rather than counted, because a counter needs a
    sequence item that every booking in the tenant contends on, and the point
    of the reference is only that a human can read it back.
    """
    return f"APT-{appointment_id.rsplit('-', 1)[-1][:10].upper()}"


def appointment_item(
    *,
    appointment_id: str,
    tenant_id: str,
    clinic_id: str,
    request: rules.BookingRequest,
    occupancy: rules.Occupancy,
    booked_by_person_id: str,
    booked_by_role: str | None,
    created_at: str,
    local_day: str,
    terms: Item | None = None,
) -> Item:
    """The appointment record. A specialist booking, so it carries no session.

    `local_day` is the date on the clinic's own calendar. It is not the UTC
    date of the start: in Douala an appointment at 00:30 is 23:30 UTC the day
    before, and filing it under that day would put it on the wrong day list.
    """
    return {
        "type": "APPOINTMENT",
        "appointmentId": appointment_id,
        "reference": reference(appointment_id),
        "tenantId": tenant_id,
        "clinicId": clinic_id,
        "patientProfileId": request.patient_profile_id,
        "appointmentTypeId": request.appointment_type_id,
        "clinicianProfileId": request.clinician_profile_id,
        "sessionId": None,
        "startAt": rules.instant(occupancy.start_at),
        "endAt": rules.instant(occupancy.end_at),
        # ClinicDayIndex reads this, on the clinic's local date. An index only
        # holds items that carried its key when they were written, so a wrong
        # value here cannot be corrected later without rewriting the item.
        "clinicDay": f"{clinic_id}#{local_day}",
        "state": "BOOKED",
        "channel": request.channel,
        "bookedByPersonId": booked_by_person_id,
        "bookedByRole": booked_by_role,
        "referralId": request.referral_id or (f"rf-{appointment_id}" if request.referral else None),
        "callbackPhone": request.callback_phone,
        "careContextId": request.care_context_id,
        "version": 1,
        "createdAt": created_at,
        # What it costs and until when it is free to cancel, as they stood then
        # (atria.data.terms). A move leaves them alone.
        **({"terms": terms} if terms else {}),
    }


def event_item(
    *,
    appointment_id: str,
    tenant_id: str,
    kind: str,
    from_state: str | None,
    to_state: str,
    actor_person_id: str,
    actor_role: str | None,
    reason: str | None,
    occurred_at: str,
) -> Item:
    """One transition, with who caused it. Drives the patient's timeline."""
    return {
        "type": "APPOINTMENT_EVENT",
        "appointmentEventId": new_id("ae"),
        "appointmentId": appointment_id,
        "tenantId": tenant_id,
        "kind": kind,
        "fromState": from_state,
        "toState": to_state,
        "actorPersonId": actor_person_id,
        "actorRole": actor_role,
        "reason": reason,
        "occurredAt": occurred_at,
    }


def lock_item(
    *, tenant_id: str, clinician_profile_id: str, unit: str, appointment_id: str, expires_at: int
) -> Item:
    return {
        "type": "SLOT_LOCK",
        "lockKey": f"{tenant_id}#{clinician_profile_id}",
        "unit": unit,
        "appointmentId": appointment_id,
        "tenantId": tenant_id,
        "expiresAt": expires_at,
    }


class Booking:
    """Reads and writes of appointments and the locks that hold their time."""

    def __init__(self, repository: Repository, *, clock: Any = None) -> None:
        self._repo = repository
        self._clock = clock or (lambda: dt.datetime.now(tz=dt.UTC))

    @property
    def repository(self) -> Repository:
        """The table this reads, for a store that keeps its records beside these."""
        return self._repo

    def now(self) -> dt.datetime:
        return self._clock()

    # ------------------------------------------------------------------ reads
    def tenant(self, tenant_id: str) -> Item:
        return self._repo.require(keys.tenant(tenant_id), what="tenant")

    def mark_first_appointment(self, tenant_id: str, when: str) -> None:
        """Record the tenant's first booking, which locks its region pack (FR-TEN-07).

        Written only while absent, so the date is the first booking's even
        when two arrive together.
        """
        self._repo.set_if_absent(keys.tenant(tenant_id), "firstAppointmentAt", when)

    def appointment_type(self, tenant_id: str, type_id: str) -> Item:
        return self._repo.require(
            keys.appointment_type(tenant_id, type_id), what="appointment type"
        )

    def patient_profile(self, tenant_id: str, patient_profile_id: str) -> Item:
        return self._repo.require(
            keys.patient_profile(tenant_id, patient_profile_id), what="patient"
        )

    def appointment(self, tenant_id: str, appointment_id: str) -> Item:
        return self._repo.require(keys.appointment(tenant_id, appointment_id), what="appointment")

    def events(self, tenant_id: str, appointment_id: str) -> list[Item]:
        """Every transition the visit has been through, oldest first."""
        pk = keys.appointment(tenant_id, appointment_id).pk
        found = self._repo.query_partition(pk, sk_prefix="EVENT#")
        return sorted(found, key=lambda e: str(e.get("occurredAt") or ""))

    def appointments_for_patient(
        self, tenant_id: str, patient_profile_id: str, *, since: str, until: str
    ) -> list[Item]:
        """A patient's own appointments in a window, earliest first (FR-VIS-01).

        The index is keyed on the patient profile alone, and a profile belongs
        to one tenant, so in practice this cannot reach across tenants. The
        tenant is checked anyway rather than inferred from that: isolation is
        a rule (FR-TEN-01), not a consequence of identifiers being random.

        Queue tickets belong in this answer too, but they arrive with the
        session queue: a ticket holds an arrival window rather than a start, so
        it is not in this index yet.
        """
        found = self._repo.query_index(
            PATIENT_INDEX,
            "patientProfileId",
            patient_profile_id,
            sort_attribute="startAt",
            between=(since, until),
        )
        return [item for item in found if item.get("tenantId") == tenant_id]

    def calendar(
        self, tenant_id: str, clinician_profile_id: str, *, since: str, until: str
    ) -> list[Item]:
        """One clinician's appointments in a window, earliest first (FR-STF-01).

        Filtered by tenant rather than trusting the identifier to be unique
        across tenants, for the same reason as the patient's own list.
        """
        found = self._repo.query_index(
            CLINICIAN_INDEX,
            "clinicianProfileId",
            clinician_profile_id,
            sort_attribute="startAt",
            between=(since, until),
        )
        return [item for item in found if item.get("tenantId") == tenant_id]

    def ahead_of(self, tenant_id: str, clinician_profile_id: str) -> list[Item]:
        """The visits still booked with one clinician from now on, earliest first."""
        now = self.now()
        found = self.calendar(
            tenant_id,
            clinician_profile_id,
            since=rules.instant(now),
            until=rules.instant(now + dt.timedelta(days=AHEAD_DAYS)),
        )
        return [a for a in found if a.get("state") in AHEAD_STATES]

    def clinic_day(self, tenant_id: str, clinic_id: str, day: str) -> list[Item]:
        """Every appointment in one clinic on one local date, earliest first.

        The index partitions on the clinic and the date alone. A clinic
        identifier is not guaranteed to be unique across tenants, so the tenant
        is checked here; without it one tenant's front desk could read
        another's day if two clinics shared a name.
        """
        found = self._repo.query_index(CLINIC_DAY_INDEX, "clinicDay", f"{clinic_id}#{day}")
        return [item for item in found if item.get("tenantId") == tenant_id]

    def clinic(self, tenant_id: str, clinic_id: str) -> Item:
        return self._repo.require(keys.clinic(tenant_id, clinic_id), what="unit")

    def region_pack(self, code: str) -> Item | None:
        return self._repo.get(keys.region_pack(code))

    def holidays(self, tenant_id: str, clinic: Item) -> frozenset[str]:
        """The public holidays this unit closes for, from the region pack."""
        code = str(self.tenant(tenant_id).get("regionPackCode") or "CM")
        return schedule.closing_holidays(self.region_pack(code), clinic)

    def zone(self, tenant_id: str) -> ZoneInfo:
        """The tenant's clock, from its region pack (FR-REM-05)."""
        tenant = self.tenant(tenant_id)
        return schedule.timezone_for(self.region_pack(str(tenant.get("regionPackCode") or "CM")))

    def locked_units(self, tenant_id: str, clinician_profile_id: str, units: list[str]) -> set[str]:
        """Which of these grid units are already held.

        One read for the whole day: a lock is its own partition, so there is no
        query that spans them and a batch get is the only way to ask.
        """
        wanted = [keys.slot_lock(tenant_id, clinician_profile_id, unit) for unit in units]
        found = self._repo.get_many(wanted)
        return {unit for unit, key in zip(units, wanted, strict=True) if (key.pk, key.sk) in found}

    def exceptions(self, tenant_id: str, clinician_profile_id: str) -> list[Item]:
        """A clinician's availability exceptions. Marking one starts a disruption (D-03)."""
        return self._repo.query_partition(
            f"{keys.TENANT}{tenant_id}#CLIN#{clinician_profile_id}", sk_prefix="EXC#"
        )

    def bookable_clinician(self, tenant_id: str, clinician_profile_id: str) -> Item:
        """The clinician's membership, which is also where their clinic comes from.

        Reading the membership rather than the profile is deliberate: the
        profile says what the clinician does, the membership says where they
        work and whether the account is still in use.
        """
        membership = self._repo.require(
            keys.staff_membership(tenant_id, clinician_profile_id), what="clinician"
        )
        if "CLINICIAN" not in membership.get("roles", []):
            raise Invalid("that staff account is not a clinician")
        if membership.get("status") not in BOOKABLE_STATUSES:
            raise Conflict("that clinician is not currently taking appointments")
        if not membership.get("clinicId"):
            raise Invalid("that clinician is not attached to a unit")
        return membership

    # ----------------------------------------------------------------- writes
    def record_reminder(
        self,
        tenant_id: str,
        appointment_id: str,
        *,
        schedule: str,
        fire_at: dt.datetime,
        message_log_id: str,
        logged_at: str,
        second: bool = False,
    ) -> Item:
        """Keep the reminder's reference on the appointment (FR-REM-01).

        The schedule's name is what a cancellation removes, and the log row's
        identity is what it marks CANCELLED. The state is not touched, so the
        change stream sees a rewrite in the same state and owes nothing. A
        second reminder keeps its own, under secondReminder...
        """
        prefix = "secondReminder" if second else "reminder"
        return self._repo.update_existing(
            keys.appointment(tenant_id, appointment_id),
            set_values={
                f"{prefix}Schedule": schedule,
                f"{prefix}ScheduledFor": rules.instant(fire_at),
                f"{prefix}LogId": message_log_id,
                f"{prefix}LoggedAt": logged_at,
            },
            what="appointment",
        )

    def await_ticket_opened(self, tenant_id: str, appointment_id: str, *, at: str) -> None:
        """A queue notice was pushed; the next look at the ticket answers it (ADR 0024)."""
        self._repo.update_existing(
            keys.appointment(tenant_id, appointment_id),
            set_values={"ticketAwaitedAt": at},
            what="appointment",
        )

    def ticket_opened(self, tenant_id: str, appointment_id: str) -> None:
        """The patient is looking at their ticket, so the push needs no text behind it."""
        self._repo.update_existing(
            keys.appointment(tenant_id, appointment_id),
            set_values={"ticketOpenedAt": rules.instant(self.now())},
            what="appointment",
            remove=("ticketAwaitedAt",),
        )

    def cancel(
        self,
        *,
        tenant_id: str,
        appointment: Item,
        cancellation: rules.Cancellation,
        actor_person_id: str,
        actor_role: str | None,
        reason: str | None,
        minutes: int,
        kind: str = "CANCELLED",
        also: Sequence[tuple[keys.Key, Item]] = (),
    ) -> tuple[Item, Item]:
        """Release the time and close the appointment, or do neither.

        `also` is written in the same transaction: the fee ledger entry the
        closure owes (atria.data.ledger).

        The update is conditional on the state the caller read, so a second
        cancellation is a 409 rather than a second closure. The locks go in the
        same transaction, because an appointment closed with its units still
        held would lose that time for good (FR-VIS-03).
        """
        appointment_id = str(appointment["appointmentId"])
        was = str(appointment["state"])
        lifecycle.require("appointment", was, cancellation.state)

        occurred_at = rules.instant(self._clock())
        # The units this appointment holds, recomputed from what it recorded
        # rather than stored, so there is one source for the occupancy.
        start_at = rules.parse_instant(appointment["startAt"], name="startAt")
        end_at = rules.parse_instant(appointment["endAt"], name="endAt")
        duration_units = round((end_at - start_at).total_seconds() / 60 / minutes)
        held = self.appointment_type(tenant_id, str(appointment["appointmentTypeId"]))
        occupancy = rules.occupancy(
            start_at,
            duration_units=duration_units,
            buffer_units=int(held.get("bufferUnits") or 0),
            minutes=minutes,
        )

        event = event_item(
            appointment_id=appointment_id,
            tenant_id=tenant_id,
            kind=kind,
            from_state=was,
            to_state=cancellation.state,
            actor_person_id=actor_person_id,
            actor_role=actor_role,
            reason=reason,
            occurred_at=occurred_at,
        )
        # The band lives on the event. It is derived from the outcome and the
        # type's window, and the fee ledger that aggregates it comes later.
        event["outcome"] = cancellation.outcome
        event["entitlement"] = cancellation.entitlement

        clinician_id = str(appointment.get("clinicianProfileId") or "")
        self._repo.change_together(
            creates=[
                (
                    keys.appointment_event(
                        tenant_id, appointment_id, occurred_at, str(event["appointmentEventId"])
                    ),
                    event,
                ),
                *also,
            ],
            updates=[
                (
                    keys.appointment(tenant_id, appointment_id),
                    {
                        "state": cancellation.state,
                        "cancelledAt": occurred_at,
                        "outcome": cancellation.outcome,
                        "entitlement": cancellation.entitlement,
                        "version": int(appointment.get("version", 1)) + 1,
                    },
                    ("state", was),
                )
            ],
            # A queue ticket or a request holds no units, so frees none.
            deletes=[]
            if appointment.get("sessionId") or not appointment.get("clinicianProfileId")
            else [keys.slot_lock(tenant_id, clinician_id, unit) for unit in occupancy.units],
            conflict="that appointment is no longer in a state that can be cancelled",
        )
        return {
            **appointment,
            "state": cancellation.state,
            "outcome": cancellation.outcome,
        }, event

    def book_specialist(
        self,
        *,
        tenant_id: str,
        clinic_id: str,
        request: rules.BookingRequest,
        occupancy: rules.Occupancy,
        actor_person_id: str,
        actor_role: str | None,
        local_day: str,
        terms: Item | None = None,
    ) -> tuple[Item, Item]:
        """Lock every unit and write the appointment, or do none of it.

        A unit already locked means somebody else got there first, which is a
        409 and not an error: the client re-reads the day and offers what is
        left.
        """
        appointment_id = new_id("a")
        # One format for every instant the booking path writes, so a record and
        # the wire agree and a sort key stays comparable.
        occurred_at = rules.instant(self._clock())
        expires_at = int((occupancy.held_until + LOCK_GRACE).timestamp())

        appointment = appointment_item(
            appointment_id=appointment_id,
            tenant_id=tenant_id,
            clinic_id=clinic_id,
            request=request,
            occupancy=occupancy,
            booked_by_person_id=actor_person_id,
            booked_by_role=actor_role,
            created_at=occurred_at,
            local_day=local_day,
            terms=terms,
        )
        event = event_item(
            appointment_id=appointment_id,
            tenant_id=tenant_id,
            kind="BOOKED",
            from_state=None,
            to_state="BOOKED",
            actor_person_id=actor_person_id,
            actor_role=actor_role,
            reason=request.reason,
            occurred_at=occurred_at,
        )

        writes: list[tuple[keys.Key, Item]] = [
            (
                keys.slot_lock(tenant_id, request.clinician_profile_id, unit),
                lock_item(
                    tenant_id=tenant_id,
                    clinician_profile_id=request.clinician_profile_id,
                    unit=unit,
                    appointment_id=appointment_id,
                    expires_at=expires_at,
                ),
            )
            for unit in occupancy.units
        ]
        writes.append((keys.appointment(tenant_id, appointment_id), appointment))
        if request.referral:
            # Where the visit came from, in the same transaction (D-12, FR-STF-14).
            writes.append(
                (
                    keys.referral(tenant_id, appointment_id),
                    {
                        "type": "REFERRAL",
                        "referralId": appointment["referralId"],
                        "appointmentId": appointment_id,
                        "tenantId": tenant_id,
                        **request.referral,
                        "receivedAt": occurred_at,
                    },
                )
            )
        writes.append(
            (
                keys.appointment_event(
                    tenant_id, appointment_id, occurred_at, str(event["appointmentEventId"])
                ),
                event,
            )
        )

        try:
            self._repo.write_together(writes)
        except Conflict as exc:
            # Only the locks can collide: the appointment and its event carry a
            # fresh identifier, so a clash is always a unit somebody else took.
            raise Conflict(
                "that time is no longer free",
                detail={
                    "clinicianProfileId": request.clinician_profile_id,
                    "startAt": rules.instant(occupancy.start_at),
                    "units": len(occupancy.units),
                },
            ) from exc
        return appointment, event

    def move(
        self,
        *,
        tenant_id: str,
        appointment: Item,
        to_state: str,
        kind: str,
        actor_person_id: str,
        actor_role: str | None,
        reason: str | None = None,
        fields: Item | None = None,
        also: Sequence[tuple[keys.Key, Item]] = (),
        without: Sequence[keys.Key] = (),
    ) -> tuple[Item, Item]:
        """One step along the lifecycle that holds or frees no time.

        Confirming, recording arrival, starting and closing a consultation and
        recording a no-show are all this: the state changes, an event says who
        did it, and nothing else moves. `without` goes in the same step: the
        fee entry of a no-show taken back. Conditional on the state the caller
        read, so two people pressing Arrived at once record one arrival.
        """
        appointment_id = str(appointment["appointmentId"])
        was = str(appointment["state"])
        lifecycle.require("appointment", was, to_state)
        occurred_at = rules.instant(self._clock())
        event = event_item(
            appointment_id=appointment_id,
            tenant_id=tenant_id,
            kind=kind,
            from_state=was,
            to_state=to_state,
            actor_person_id=actor_person_id,
            actor_role=actor_role,
            reason=reason,
            occurred_at=occurred_at,
        )
        changed = {
            **(fields or {}),
            "state": to_state,
            "version": int(appointment.get("version", 1)) + 1,
        }
        self._repo.change_together(
            creates=[
                (
                    keys.appointment_event(
                        tenant_id, appointment_id, occurred_at, str(event["appointmentEventId"])
                    ),
                    event,
                ),
                *also,
            ],
            updates=[(keys.appointment(tenant_id, appointment_id), changed, ("state", was))],
            deletes=without,
            conflict="that appointment changed while you were looking at it; open it again",
        )
        return {**appointment, **changed}, event

    def held(self, tenant_id: str, appointment: Item, *, minutes: int) -> rules.Occupancy:
        """The units an appointment holds now, recomputed from what it recorded."""
        start_at = rules.parse_instant(appointment["startAt"], name="startAt")
        end_at = rules.parse_instant(appointment["endAt"], name="endAt")
        duration_units = round((end_at - start_at).total_seconds() / 60 / minutes)
        kind = self.appointment_type(tenant_id, str(appointment["appointmentTypeId"]))
        return rules.occupancy(
            start_at,
            duration_units=duration_units,
            buffer_units=int(kind.get("bufferUnits") or 0),
            minutes=minutes,
        )

    def reschedule(
        self,
        *,
        tenant_id: str,
        appointment: Item,
        clinician_profile_id: str,
        clinic_id: str,
        occupancy: rules.Occupancy,
        rescheduled_by: str,
        actor_person_id: str,
        actor_role: str | None,
        reason: str | None,
        minutes: int,
        local_day: str,
    ) -> tuple[Item, Item]:
        """Move an appointment to new time, holding the new units and freeing the old.

        The same record moves, keeping its reference, so the patient quotes one
        number whatever happens to the visit; the event keeps where it was, which
        is the link from the new time to the old (FR-VIS-07). Units the old and
        new times share, with the same clinician, are simply kept: locking them
        again would collide with the appointment's own locks.

        A record already RESCHEDULED passes back through BOOKED on its way, the
        path the lifecycle draws for a second move.
        """
        appointment_id = str(appointment["appointmentId"])
        was = str(appointment["state"])
        # A disrupted visit given a new time is booked again: the patient
        # accepted a slot (FR-STF-10). Any other move lands in RESCHEDULED.
        to_state = "BOOKED" if was == "DISRUPTED" else "RESCHEDULED"
        if was == "RESCHEDULED":
            lifecycle.require("appointment", was, "BOOKED")
            lifecycle.require("appointment", "BOOKED", "RESCHEDULED")
        else:
            lifecycle.require("appointment", was, to_state)

        old_clinician = str(appointment["clinicianProfileId"])
        old_units = set(self.held(tenant_id, appointment, minutes=minutes).units)
        new_units = set(occupancy.units)
        same = old_clinician == clinician_profile_id
        to_lock = sorted(new_units - old_units) if same else sorted(new_units)
        to_free = sorted(old_units - new_units) if same else sorted(old_units)
        if len(to_lock) + len(to_free) + 2 > MAX_TRANSACTION:
            raise Invalid(
                "that move is too large to make in one step; cancel and book again",
                detail={"units": len(to_lock) + len(to_free)},
            )

        occurred_at = rules.instant(self._clock())
        expires_at = int((occupancy.held_until + LOCK_GRACE).timestamp())
        event = event_item(
            appointment_id=appointment_id,
            tenant_id=tenant_id,
            kind="RESCHEDULED",
            from_state=was,
            to_state=to_state,
            actor_person_id=actor_person_id,
            actor_role=actor_role,
            reason=reason,
            occurred_at=occurred_at,
        )
        event["rescheduledBy"] = rescheduled_by
        event["previousStartAt"] = appointment["startAt"]
        event["previousEndAt"] = appointment["endAt"]
        event["previousClinicianProfileId"] = old_clinician
        if rescheduled_by == "CLINIC":
            # What a clinic move owes the patient (FR-MSR-06). Recorded, never settled.
            event["outcome"] = "CLINIC_RESCHEDULED"
            event["entitlement"] = "NONE"

        changed = {
            "state": to_state,
            "startAt": rules.instant(occupancy.start_at),
            "endAt": rules.instant(occupancy.end_at),
            "clinicianProfileId": clinician_profile_id,
            "clinicId": clinic_id,
            "clinicDay": f"{clinic_id}#{local_day}",
            "rescheduledAt": occurred_at,
            # Who moved it, None for the patient: the notice of a move the
            # patient made themselves is not worth a text (notify/sender).
            "rescheduledByRole": actor_role,
            "version": int(appointment.get("version", 1)) + 1,
        }
        creates: list[tuple[keys.Key, Item]] = [
            (
                keys.slot_lock(tenant_id, clinician_profile_id, unit),
                lock_item(
                    tenant_id=tenant_id,
                    clinician_profile_id=clinician_profile_id,
                    unit=unit,
                    appointment_id=appointment_id,
                    expires_at=expires_at,
                ),
            )
            for unit in to_lock
        ]
        creates.append(
            (
                keys.appointment_event(
                    tenant_id, appointment_id, occurred_at, str(event["appointmentEventId"])
                ),
                event,
            )
        )
        self._repo.change_together(
            creates=creates,
            updates=[(keys.appointment(tenant_id, appointment_id), changed, ("state", was))],
            deletes=[keys.slot_lock(tenant_id, old_clinician, unit) for unit in to_free],
            conflict="that time is no longer free, or the appointment changed; choose again",
        )
        return {**appointment, **changed}, event
