"""A copy of what the hospital holds about a person, for that person (FR-PRV-03, ADR 0042).

    POST /me/export    everything about the caller, or about a child they look after

One answer, made while they wait: the web page saves it as a file a machine can
read, and lays the same thing out as a document. It lives with the bookings
because the answers given before a visit are here, on a key no other service
holds.

What is left out is named in the answer (`leftOut`), so that a person knows
what else there is to ask for.

Asking is written in the audit log before anything is given, and nothing is
given if it cannot be.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from atria.core import desk_notice, intake
from atria.core import feedback as feedback_rules
from atria.core.audited import READ
from atria.core.errors import Invalid
from atria.core.principal import Principal
from atria.data import audit as trail
from atria.data import keys
from atria.data.booking import FUTURE_YEARS, HISTORY_YEARS
from atria.data.guardians import Guardians
from atria.data.ledger import entry_view
from atria.data.messages import Messages
from atria.data.push import Subscriptions
from atria.data.repository import Item
from atria.http import audit, requests
from atria.http.views import appointment_view, event_view
from atria.services.booking import care
from atria.services.booking.appointments import booking

FORMAT = "atria.my-data.v1"

# Messages are filed by day, so only those about a visit this recent are looked up.
MESSAGES_BACK = dt.timedelta(days=365)

# What the hospital holds and this copy does not, and why it is asked for in person.
LEFT_OUT = (
    # Who opened the record: the names of colleagues are on it.
    "WHO_READ_THE_RECORD",
    # Written by one doctor for another (services/booking/appointments.py).
    "REFERRAL_NOTES",
    # A colleague's reason for moving or cancelling a visit (http/views.py).
    "STAFF_REASONS",
    "MESSAGES_OVER_A_YEAR_OLD",
)

# Fields of a visit that are the system's own and tell a person nothing.
INTERNAL = ("tenantId", "bookedByPersonId", "careContextId", "version", "referralId")


def _z(at: dt.datetime) -> str:
    return at.astimezone(dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def _whose(principal: Principal, wanted: object) -> tuple[Item, Item]:
    """The patient profile and person the copy is about: one's own, or one's child's."""
    data = booking()
    if wanted and str(wanted) != principal.patient_profile_id:
        return Guardians(data.repository).child(
            principal.tenant_id, principal.person_id, str(wanted)
        )
    if principal.patient_profile_id is None:
        raise Invalid("this account holds no patient record")
    profile = data.patient_profile(principal.tenant_id, principal.patient_profile_id)
    return profile, data.repository.require(keys.person(str(profile["personId"])), what="person")


def export(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    body = requests.json_body(event) if event.get("body") else {}
    profile, person = _whose(principal, body.get("patientProfileId"))
    data = booking()
    tenant = data.tenant(principal.tenant_id)
    now = data.now()
    _record(principal, event, str(profile["patientProfileId"]))
    visits = data.appointments_for_patient(
        principal.tenant_id,
        str(profile["patientProfileId"]),
        since=_z(now.replace(year=now.year - HISTORY_YEARS)),
        until=_z(now.replace(year=now.year + FUTURE_YEARS)),
    )
    histories = {
        str(v["appointmentId"]): data.events(principal.tenant_id, str(v["appointmentId"]))
        for v in visits
    }
    return {
        "format": FORMAT,
        "madeAt": _z(now),
        "hospital": tenant.get("name"),
        "timeZone": str(data.zone(principal.tenant_id)),
        "person": {
            name: person.get(name)
            for name in (
                "givenName",
                "familyName",
                "dateOfBirth",
                "phoneE164",
                "phoneVerifiedAt",
                "email",
                "preferredLanguage",
                "createdAt",
                "termsAcceptedAt",
                "termsVersion",
            )
        },
        "patient": {
            "patientNumber": profile.get("patientNumber"),
            "source": profile.get("source") or "SELF",
            "createdAt": profile.get("createdAt"),
            "guardian": _guardian(profile),
            "privacyNotice": _notice(person),
        },
        "visits": _visits(principal, visits, histories),
        "messages": _messages(principal.tenant_id, visits, histories, now=now),
        "consents": _consents(person),
        # An account that is somebody else's to sign in to has devices of its own.
        "devicesNotified": len(Subscriptions(data.repository).of(str(person["personId"]))),
        "leftOut": list(LEFT_OUT),
    }


def _guardian(profile: Item) -> dict[str, Any] | None:
    guardian_id = profile.get("guardianPersonId")
    if not guardian_id:
        return None
    found = booking().repository.get(keys.person(str(guardian_id))) or {}
    return {
        "givenName": found.get("givenName"),
        "familyName": found.get("familyName"),
        "relation": profile.get("guardianRelation"),
        "since": profile.get("guardianSince"),
    }


def _visits(
    principal: Principal, visits: list[Item], histories: dict[str, list[Item]]
) -> list[dict[str, Any]]:
    tenant_id = principal.tenant_id
    repo = booking().repository
    ids = [str(v["appointmentId"]) for v in visits]

    def named(field: str, key: Any) -> dict[str, Item]:
        wanted = {str(v[field]): key(tenant_id, str(v[field])) for v in visits if v.get(field)}
        held = repo.get_many(list(wanted.values()))
        return {i: held.get((k.pk, k.sk)) or {} for i, k in wanted.items()}

    units = named("clinicId", keys.clinic)
    types = named("appointmentTypeId", keys.appointment_type)
    doctors = named("clinicianProfileId", keys.clinician_profile)
    beside = repo.get_many(
        [
            key(tenant_id, i)
            for i in ids
            for key in (keys.fee_ledger_entry, keys.referral, keys.feedback)
        ]
    )
    answers = care.care().repository.get_many([keys.care_context(tenant_id, i) for i in ids])

    # Many visits ask the same questions, so each version of a form is read once.
    asked = {
        form: care.forms().version(tenant_id, *form)
        for form in {_form_of(a) for a in answers.values()}
        if form[0]
    }

    def of(held: dict[tuple[str, str], Item], key: keys.Key) -> Item | None:
        return held.get((key.pk, key.sk))

    shown = []
    for visit in visits:
        i = str(visit["appointmentId"])
        doctor = doctors.get(str(visit.get("clinicianProfileId")), {})
        referral = of(beside, keys.referral(tenant_id, i))
        said = of(beside, keys.feedback(tenant_id, i))
        given = of(answers, keys.care_context(tenant_id, i))
        view = {k: v for k, v in appointment_view(visit).items() if k not in INTERNAL}
        shown.append(
            view
            | {
                "unit": units.get(str(visit.get("clinicId")), {}).get("name"),
                "type": types.get(str(visit.get("appointmentTypeId")), {}).get("name"),
                "clinician": " ".join(
                    str(doctor.get(n) or "") for n in ("givenName", "familyName")
                ).strip()
                or None,
                "callbackPhone": visit.get("callbackPhone") or None,
                "history": [
                    event_view(e, staff=False, person_id=principal.person_id) for e in histories[i]
                ],
                "feeRecord": entry_view(of(beside, keys.fee_ledger_entry(tenant_id, i))),
                "referral": {
                    "referringFacility": referral.get("referringFacility"),
                    "referringClinicianName": referral.get("referringClinicianName") or None,
                }
                if referral
                else None,
                "answersBefore": {
                    "answers": intake.read_back(asked.get(_form_of(given)), given.get("answers")),
                    "submittedAt": given.get("submittedAt"),
                }
                if given
                else None,
                "feedback": {
                    name: said.get(name)
                    for name in (
                        *feedback_rules.SCORES,
                        "wouldReturn",
                        "comment",
                        "flagged",
                        "submittedAt",
                    )
                }
                if said
                else None,
            }
        )
    return shown


def _form_of(given: Item) -> tuple[str, int]:
    return str(given.get("intakeFormId") or ""), int(given.get("formVersion") or 1)


def _messages(
    tenant_id: str, visits: list[Item], histories: dict[str, list[Item]], *, now: dt.datetime
) -> list[dict[str, Any]]:
    """What was sent about their visits of the last year, whoever it went to.

    A message is filed on the day it was arranged, which is a day something
    happened to the visit: a booking, a move, the visit itself. A notice
    written just before midnight is filed on the next, so that day is read too.
    """
    since = _z(now - MESSAGES_BACK)
    recent = [v for v in visits if str(v["startAt"]) >= since]
    moments = {
        str(at)[:10]
        for v in recent
        for at in (
            v["startAt"],
            v.get("reminderLoggedAt"),
            v.get("secondReminderLoggedAt"),
            *(e.get("occurredAt") for e in histories[str(v["appointmentId"])]),
        )
        if at
    }
    days = {
        (dt.date.fromisoformat(day) + dt.timedelta(days=n)).isoformat()
        for day in moments
        for n in (0, 1)
    }
    ids = {str(v["appointmentId"]) for v in recent}
    store = Messages(booking().repository)
    rows = [
        row
        for day in sorted(d for d in days if d <= _z(now)[:10])
        for row in store.for_day(tenant_id, day)
        if row.get("appointmentId") in ids
    ]
    return [
        {
            "appointmentId": r.get("appointmentId"),
            "kind": r.get("kind"),
            "channel": r.get("channel"),
            "sentTo": r.get("recipient") or None,
            "deliveryState": r.get("deliveryState"),
            "at": r.get("settledAt") or r.get("sentAt"),
        }
        for r in rows
    ]


def _notice(person: Item) -> dict[str, Any] | None:
    """What was said at the desk, a no as much as a yes; not who read it out."""
    held = person.get("privacyNotice")
    return held and {name: held.get(name) for name in ("answer", "version", "language", "at")}


def _consents(person: Item) -> list[dict[str, Any]]:
    rows = booking().repository.query_partition(
        keys.person(str(person["personId"])).pk, sk_prefix="CONSENT#"
    )
    return [
        {name: r.get(name) for name in ("basis", "method", "grantedAt", "withdrawnAt")}
        # A notice read aloud keeps its version by its own name (core/desk_notice.py).
        | {"version": r.get("version") or r.get("noticeVersion")}
        # The agreement to the terms is kept by its kind (core/terms.py).
        | {"purpose": r.get("purpose") or r.get("kind")}
        | {
            "byGuardian": r.get("grantedByPersonId") not in (None, person["personId"])
            or r.get("answeredBy") == desk_notice.GUARDIAN
        }
        for r in rows
    ]


def _record(principal: Principal, event: dict[str, Any], patient_profile_id: str) -> None:
    """A copy was asked for: who, when, from where and of whose data (FR-PRV-06)."""
    log = audit.audit_log()
    log.record(
        trail.entry_item(
            tenant_id=principal.tenant_id,
            occurred_at=log.now().isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            actor_person_id=principal.person_id,
            actor_staff_id=None,
            actor_role="PATIENT",
            action="patient.export",
            kind=READ,
            subject_type="PATIENT",
            subject_id=patient_profile_id,
            clinic_id=None,
            patient_profile_ids=[patient_profile_id],
            reason=None,
            flags=[],
            source=audit.source_of(event),
            status=200,
        )
    )
