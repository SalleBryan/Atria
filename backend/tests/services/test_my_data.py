# ruff: noqa: F401, F811  the fixtures are imported, and pytest passes them by name
"""A copy of one's own data (FR-PRV-03, ADR 0042)."""

from __future__ import annotations

import datetime as dt
import json

import pytest
from test_appointment_cancel import NOW, START, TENANT, staff_context, wired
from test_feedback import give, hospital, set_tenant, z
from test_guardians import CHILD, account, add, book, call, rule, world

from atria.core import desk_notice
from atria.data import audit as trail
from atria.data import keys
from atria.data.intake import CareContexts
from atria.data.people import People
from atria.http import audit
from atria.services.audit import log as audit_service
from atria.services.booking import appointments as service
from atria.services.booking import care

pytestmark = pytest.mark.usefixtures("table")


@pytest.fixture
def desk(hospital, monkeypatch):
    repository, clinician, mother, visit = hospital
    audit.use(trail.AuditLog(repository, clock=lambda: NOW))
    care.use(CareContexts(repository))
    yield repository, clinician, mother, visit
    audit.use(None)
    care.use(None)


def export(who, body=None, **extra):
    return call(service.handler, "POST", "/me/export", who, body=body, **extra)


def entries(repository):
    rows = repository.query_partition(keys.audit_entry(TENANT, z(NOW)[:10], "", "").pk)
    return [r for r in rows if r.get("action") == "patient.export"]


def test_fr_prv_03_the_copy_holds_what_they_gave_and_what_happened(desk):
    repository, clinician, mother, visit = desk
    status, booked = book(mother, clinician)
    assert status == 201
    ahead = booked["appointmentId"]
    form = {
        "type": "INTAKE_FORM",
        "fields": [
            {"id": "q1", "label": "What brings you?", "kind": "longText"},
            {
                "id": "q2",
                "label": "Since when?",
                "kind": "choice",
                "options": [{"id": "d", "label": "Days"}, {"id": "w", "label": "Weeks"}],
            },
        ],
    }
    repository.put(keys.intake_form(TENANT, "f-1", 2), form)
    repository.put(
        keys.care_context(TENANT, ahead),
        {
            "type": "CARE_CONTEXT",
            "intakeFormId": "f-1",
            "formVersion": 2,
            "answers": {"gone": True, "q2": "w", "q1": "A cough"},
            "submittedAt": z(NOW),
        },
    )
    repository.put(
        keys.message_log(TENANT, z(NOW)[:10], z(NOW), "m-1"),
        {
            "type": "MESSAGE_LOG",
            "appointmentId": ahead,
            "kind": "BOOKING_CONFIRMATION",
            "channel": "SMS",
            "recipient": "+237600000001",
            "deliveryState": "DELIVERED",
            "sentAt": z(NOW),
        },
    )
    past = visit()
    give(mother, past, comment="Kind")

    status, copy = export(mother)
    assert status == 200
    assert copy["format"] == "atria.my-data.v1"
    assert copy["person"]["givenName"] == "Amina"
    assert copy["person"]["email"] == "amina@example.com"
    assert copy["patient"]["patientNumber"]
    shown = {v["appointmentId"]: v for v in copy["visits"]}
    assert set(shown) == {ahead, past}
    # Beside the questions as they were asked, in the form's order.
    assert shown[ahead]["answersBefore"]["answers"] == [
        {"question": "What brings you?", "answer": "A cough"},
        {"question": "Since when?", "answer": "Weeks"},
        {"question": "gone", "answer": True},
    ]
    visit_row = repository.get(keys.appointment(TENANT, ahead))
    unit = repository.get(keys.clinic(TENANT, visit_row["clinicId"]))
    kind = repository.get(keys.appointment_type(TENANT, visit_row["appointmentTypeId"]))
    assert shown[ahead]["unit"] == unit.get("name")
    assert shown[ahead]["type"] == kind.get("name")
    assert shown[ahead]["clinician"]
    assert [e["kind"] for e in shown[ahead]["history"]] == ["BOOKED"]
    assert shown[past]["feedback"]["comment"] == "Kind"
    assert [(m["kind"], m["sentTo"]) for m in copy["messages"]] == [
        ("BOOKING_CONFIRMATION", "+237600000001")
    ]
    assert "FEEDBACK" in {c["purpose"] for c in copy["consents"]}
    json.dumps(copy)


def test_asking_is_in_the_audit_log_without_the_patients_name(desk):
    repository, _clinician, mother, _visit = desk
    assert export(mother)[0] == 200
    (entry,) = entries(repository)
    assert entry["patientProfileIds"] == [mother["patientProfileId"]]
    assert entry["actorRole"] == "PATIENT"
    view = audit_service.entry_view(entry, {mother["personId"]: "Amina Ngo"}, {})
    assert view["actorName"] == "A patient"


def test_nothing_is_given_when_the_asking_cannot_be_written(desk, monkeypatch):
    _repository, _clinician, mother, _visit = desk

    def refuse(*_a, **_k):
        raise RuntimeError("no")

    monkeypatch.setattr(trail.AuditLog, "record", refuse)
    status, body = export(mother)
    assert status == 500
    assert "Amina" not in str(body)


def test_nobody_elses_visits_are_in_it(desk):
    repository, _clinician, mother, visit = desk
    other = account(People(repository), "Paul", "1980-01-01", "+237677000002", None)
    visit(other)
    assert export(mother)[1]["visits"] == []


def test_a_guardian_gets_their_childs_copy_and_nobody_elses(desk):
    repository, _clinician, mother, _visit = desk
    child = add(mother)[1]["patientProfileId"]
    status, copy = export(mother, {"patientProfileId": child})
    assert status == 200
    assert copy["person"]["givenName"] == "Junior"
    assert copy["patient"]["guardian"]["givenName"] == "Amina"
    assert entries(repository)[0]["patientProfileIds"] == [child]
    other = account(People(repository), "Paul", "1980-01-01", "+237677000002", None)
    assert rule(export(other, {"patientProfileId": child})[1]) == "NOT_THEIR_GUARDIAN"


def test_staff_have_no_copy_to_ask_for(desk):
    assert export(staff_context())[0] == 400


def test_it_says_what_is_left_out_and_shows_no_colleagues_reason(desk):
    repository, _clinician, mother, visit = desk
    name = visit()
    repository.put(
        keys.appointment_event(TENANT, name, z(NOW), "ae-1"),
        {
            "type": "APPOINTMENT_EVENT",
            "kind": "RESCHEDULED",
            "actorPersonId": "p-desk",
            "actorRole": "RECEPTIONIST",
            "reason": "The doctor asked to swap",
            "occurredAt": z(NOW),
        },
    )
    repository.put(
        keys.referral(TENANT, name),
        {"type": "REFERRAL", "referringFacility": "A clinic", "referralNote": "Suspected"},
    )
    copy = export(mother)[1]
    assert {"WHO_READ_THE_RECORD", "REFERRAL_NOTES", "STAFF_REASONS"} <= set(copy["leftOut"])
    for hidden in ("swap", "Suspected", "p-desk"):
        assert hidden not in str(copy)
    assert copy["visits"][0]["referral"]["referringFacility"] == "A clinic"


def test_what_was_said_to_the_notice_at_the_desk_is_in_it(desk):
    repository, _clinician, mother, _visit = desk
    given = {"answer": "AGREED", "version": "0.1", "language": "fr"}
    kept = desk_notice.standing(
        given, answered_by=desk_notice.GUARDIAN, asked_by="p-desk", at=z(NOW)
    )
    person = keys.person(mother["personId"])
    repository.put(person, {**repository.get(person), "privacyNotice": kept})
    for row in desk_notice.consents(kept, mother["personId"]):
        repository.put(keys.Key(person.pk, f"CONSENT#{row['purpose']}"), row)
    copy = export(mother)[1]
    assert copy["patient"]["privacyNotice"] == {**given, "at": z(NOW)}
    said = [c for c in copy["consents"] if c["method"] == desk_notice.METHOD]
    assert {(c["purpose"], c["version"], c["byGuardian"]) for c in said} == {
        ("BOOKING", "0.1", True),
        ("REMINDERS", "0.1", True),
    }
    # Who read it out is a colleague's name, and is not in it.
    assert "p-desk" not in str(copy)
