"""Key builders for the single table design.

The patterns come from the specification (spec/atria_spec/keys.py, and the key
tables in the Technical Document). Nothing else in the codebase writes a key by
hand: a typo in a prefix is a silent data bug, so every key is built here and
the builders are tested against the specification patterns.

Every key except the region pack and the person is prefixed with the tenant, so
one tenant's query can never reach another's items (ADR 0013 and the tenancy
requirements).
"""

from __future__ import annotations

from dataclasses import dataclass

TENANT = "TENANT#"


@dataclass(frozen=True, slots=True)
class Key:
    """A composed primary key."""

    pk: str
    sk: str

    def as_item(self) -> dict[str, str]:
        return {"pk": self.pk, "sk": self.sk}


# ---------------------------------------------------------------- configuration
def tenant(tenant_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}", "META")


def region_pack(code: str) -> Key:
    return Key(f"REGION#{code}", "PACK")


def clinic(tenant_id: str, clinic_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#CLINIC#{clinic_id}", "PROFILE")


def appointment_type(tenant_id: str, type_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#TYPE#{type_id}", "TYPE")


def intake_form(tenant_id: str, form_id: str, version: int) -> Key:
    return Key(f"{TENANT}{tenant_id}#FORM#{form_id}", f"V#{version}")


def intake_form_current(tenant_id: str, form_id: str) -> Key:
    """The form's current version, again, listed in the directory."""
    return Key(f"{TENANT}{tenant_id}#FORM#{form_id}", "CURRENT")


def fee_band(tenant_id: str, band_id: str, effective_from: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#FEE#{band_id}", f"FROM#{effective_from}")


# ------------------------------------------------------------ people and consent
def person(person_id: str) -> Key:
    return Key(f"PERSON#{person_id}", "PERSON")


def patient_profile(tenant_id: str, patient_profile_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#PAT#{patient_profile_id}", "PROFILE")


def counter(tenant_id: str, name: str) -> Key:
    """A tenant's running number, such as the next patient number."""
    return Key(f"{TENANT}{tenant_id}", f"COUNTER#{name}")


def register_entry(tenant_id: str, kind: str, value: str, patient_profile_id: str) -> Key:
    """One way of finding a patient: kind is NAME, PHONE or NUM (atria.data.register)."""
    return Key(f"{TENANT}{tenant_id}#REG", f"{kind}#{value}#{patient_profile_id}")


def staff_membership(tenant_id: str, staff_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#STAFF#{staff_id}", "MEMBERSHIP")


def clinician_profile(tenant_id: str, staff_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#STAFF#{staff_id}", "CLINICIAN")


def consent_record(person_id: str, granted_at: str, consent_id: str) -> Key:
    return Key(f"PERSON#{person_id}", f"CONSENT#{granted_at}#{consent_id}")


def guardian_code(tenant_id: str, code: str) -> Key:
    """A code a young person gives their guardian, gone after a day (atria.data.guardians)."""
    return Key(f"{TENANT}{tenant_id}#GUARDCODE#{code}", "CODE")


def push_subscription(person_id: str, subscription_id: str) -> Key:
    """One browser or device a person allowed notifications on (atria.data.push)."""
    return Key(f"PERSON#{person_id}", f"PUSH#{subscription_id}")


def priority_allowance(tenant_id: str, staff_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#STAFF#{staff_id}", "PRIORITY")


# ------------------------------------------------------------------- scheduling
def availability_template(tenant_id: str, clinician_id: str, weekday: int) -> Key:
    return Key(f"{TENANT}{tenant_id}#CLIN#{clinician_id}", f"AVAIL#{weekday}")


def availability_exception(tenant_id: str, clinician_id: str, start: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#CLIN#{clinician_id}", f"EXC#{start}")


def schedule_change(tenant_id: str, clinician_id: str, at: str, change_id: str) -> Key:
    """One change to a clinician's hours or time off that somebody else made (ADR 0040)."""
    return Key(f"{TENANT}{tenant_id}#CLIN#{clinician_id}", f"CHANGE#{at}#{change_id}")


def session(tenant_id: str, session_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#SESSION#{session_id}", "SESSION")


def session_listing(tenant_id: str, clinic_id: str, date: str, start: str, session_id: str) -> Key:
    """A unit's sessions by date, so a week of them is one query (atria.data.sessions)."""
    return Key(f"{TENANT}{tenant_id}#SESSIONS#{clinic_id}", f"{date}#{start}#{session_id}")


def queue_ticket(tenant_id: str, session_id: str, request_ts: str, ticket_id: str) -> Key:
    """Order comes from the server request timestamp. Guard SERVER_ASSIGNED_ORDER."""
    return Key(f"{TENANT}{tenant_id}#SESSION#{session_id}", f"TICKET#{request_ts}#{ticket_id}")


def slot_lock(tenant_id: str, clinician_id: str, unit_start: str) -> Key:
    """One item per grid unit. The conditional write on these is what makes a
    booking atomic across N consecutive units (ADR 0004)."""
    return Key(f"{TENANT}{tenant_id}#LOCK#{clinician_id}#{unit_start}", "LOCK")


# ------------------------------------------------------------------ appointments
def appointment(tenant_id: str, appointment_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#APPT#{appointment_id}", "APPT")


def appointment_event(tenant_id: str, appointment_id: str, ts: str, event_id: str) -> Key:
    """One item per transition, ordered by when it happened.

    The identifier is part of the sort key because two transitions can land in
    the same second, and a key that collided would make the second one cancel
    the transaction it arrived in. Queue tickets, message log entries and audit
    entries are keyed the same way, for the same reason.
    """
    return Key(f"{TENANT}{tenant_id}#APPT#{appointment_id}", f"EVENT#{ts}#{event_id}")


def referral(tenant_id: str, appointment_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#APPT#{appointment_id}", "REFERRAL")


def fee_ledger_entry(tenant_id: str, appointment_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#APPT#{appointment_id}", "LEDGER")


def feedback_listing(tenant_id: str, month: str, appointment_id: str) -> Key:
    """Which visits of a month were spoken of. It holds no answer, only where to read one."""
    return Key(f"{TENANT}{tenant_id}#FEEDBACKS#{month}", appointment_id)


def feedback(tenant_id: str, appointment_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#APPT#{appointment_id}", "FEEDBACK")


def reminder(tenant_id: str, appointment_id: str, send_at: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#APPT#{appointment_id}", f"REMINDER#{send_at}")


def care_context(tenant_id: str, appointment_id: str) -> Key:
    """Lives in its own table, on its own customer-managed key, with a TTL."""
    return Key(f"{TENANT}{tenant_id}#APPT#{appointment_id}", "CARE")


# ----------------------------------------------------------- messaging and audit
def message_log(tenant_id: str, day: str, sent_at: str, message_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#MSG#{day}", f"{sent_at}#{message_id}")


def sms_spend(tenant_id: str, day: str) -> Key:
    """What a tenant's texts have cost on one day, on its own clock."""
    return Key(f"{TENANT}{tenant_id}#SMSSPEND", day)


def phone_code(person_id: str) -> Key:
    """The one code a person has asked for and not used yet (atria.data.phone_codes)."""
    return Key(f"PERSON#{person_id}", "PHONECODE")


def phone_code_count(tenant_id: str, day: str, who: str) -> Key:
    """Codes sent on one day: to a number, for a person, or by the hospital."""
    return Key(f"{TENANT}{tenant_id}#PHONECODES#{day}", who)


def provider_message(provider_message_id: str) -> Key:
    """Where a provider's message identifier points back to its log row.

    A delivery report names only the provider's identifier, and an SMS report
    not even the tenant, so this is the one message key outside a tenant."""
    return Key(f"PROVIDER#{provider_message_id}", "MESSAGE")


def idempotency(tenant_id: str, key: str) -> Key:
    """One record per idempotency key, per tenant.

    Scoped to the tenant so one tenant's key cannot collide with another's,
    and expired by the table's TTL rather than deleted by anything (FR-BKG-04).
    """
    return Key(f"{TENANT}{tenant_id}#IDEM#{key}", "RECORD")


def audit_entry(tenant_id: str, day: str, ts: str, audit_id: str) -> Key:
    return Key(f"{TENANT}{tenant_id}#AUDIT#{day}", f"{ts}#{audit_id}")


def audit_view(tenant_id: str, person_id: str, action: str, subject_id: str) -> Key:
    """Where a screen that refreshes itself is remembered; outside the entries' partitions."""
    return Key(f"{TENANT}{tenant_id}#VIEWING#{person_id}", f"{action}#{subject_id}")
