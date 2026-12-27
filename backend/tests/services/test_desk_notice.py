# ruff: noqa: F401, F811  the wired fixture is imported, and pytest passes it by name
"""The privacy notice read aloud at the desk (FR-PRV-01, FR-PRV-02, ADR 0044)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from test_appointment_cancel import NOW, TENANT, staff_context, wired
from test_guardians import CHILD, MANAGER, add, book, call, rule, world

from atria.core import desk_notice
from atria.data import keys
from atria.data.register import Register
from atria.http import audit
from atria.services.patients import register as patients

pytestmark = pytest.mark.usefixtures("table")

YES = {"answer": "AGREED", "version": desk_notice.VERSIONS[0], "language": "fr"}
NO = {**YES, "answer": "REFUSED"}
NEW = {"givenName": "Brice", "familyName": "Tagne", "phoneE164": "+237677000002"}


def register(context=None, **extra):
    return call(
        patients.handler, "POST", "/patients", context or staff_context(), {}, {**NEW, **extra}
    )


def answer(patient_id, said, context=None):
    return call(
        patients.handler,
        "PUT",
        "/patients/{id}/privacy-notice",
        context or staff_context(),
        {"id": patient_id},
        said,
    )


def standing(patient_id):
    record = call(patients.handler, "GET", "/patients/{id}", staff_context(), {"id": patient_id})
    return record[1]["privacyNotice"]


def consents(repository, patient_id):
    profile = repository.get(keys.patient_profile(TENANT, patient_id))
    return repository.query_partition(keys.person(profile["personId"]).pk, sk_prefix="CONSENT#")


class TestTheWords:
    @pytest.mark.parametrize("language", ["en", "fr", "pcm"])
    def test_every_language_is_the_version_the_desk_sends(self, language):
        path = Path(__file__).parents[3] / f"web/src/i18n/locales/{language}/deskNotice.json"
        assert json.loads(path.read_text(encoding="utf-8"))["version"] == desk_notice.VERSIONS[0]


class TestANewRecord:
    def test_a_yes_is_kept_with_who_asked_in_what_language_and_when(self, world):
        repository = world[0]
        status, made = register(privacyNotice=YES)
        assert status == 201
        kept = consents(repository, made["patientProfileId"])
        assert {c["purpose"] for c in kept} == {"BOOKING", "REMINDERS"}
        for consent in kept:
            assert consent["method"] == "DESK_SPOKEN"
            assert (consent["noticeVersion"], consent["language"]) == (YES["version"], "fr")
            assert consent["askedByPersonId"] == staff_context()["personId"]
            assert consent["grantedByPersonId"] == consent["subjectPersonId"]
            assert consent["grantedAt"].startswith(NOW.date().isoformat())
        now = standing(made["patientProfileId"])
        assert (now["answer"], now["how"], now["answeredBy"]) == ("AGREED", "DESK", "PATIENT")

    def test_a_childs_answer_is_their_parents(self, world):
        _status, made = register(dateOfBirth=CHILD, privacyNotice=YES)
        assert standing(made["patientProfileId"])["answeredBy"] == "GUARDIAN"
        kept = consents(world[0], made["patientProfileId"])
        assert all("grantedByPersonId" not in c for c in kept)

    def test_somebody_who_says_no_is_not_written_down(self, world):
        status, refused = register(privacyNotice=NO)
        assert (status, rule(refused)) == (409, "NOT_AGREED")
        assert Register(world[0]).by_phone(TENANT, NEW["phoneE164"]) == []

    def test_an_urgent_patient_is_registered_first_and_asked_later(self, world):
        status, made = register()
        assert status == 201
        assert standing(made["patientProfileId"]) is None

    def test_the_checks_come_before_the_reading_and_keep_nothing(self, world):
        assert register(checkOnly=True) == (200, {"clear": True, "underAge": False})
        assert register(checkOnly=True, dateOfBirth=CHILD)[1]["underAge"] is True
        assert Register(world[0]).by_phone(TENANT, NEW["phoneE164"]) == []
        register()
        status, known = register(checkOnly=True)
        assert (status, rule(known)) == (409, "SAME_NUMBER")

    @pytest.mark.parametrize(
        "wrong", [{"answer": "MAYBE"}, {"version": "9.9"}, {"language": "de"}, {"answer": None}]
    )
    def test_what_was_read_and_said_has_to_be_known(self, world, wrong):
        assert register(privacyNotice={**YES, **wrong})[0] == 400


class TestLater:
    @pytest.fixture
    def patient(self, world):
        return register()[1]["patientProfileId"]

    def test_the_answer_is_added_to_the_record(self, world, patient):
        audit.begin()
        status, now = answer(patient, YES)
        assert (status, now["privacyNotice"]["answer"]) == (200, "AGREED")
        assert standing(patient)["language"] == "fr"

    def test_a_no_withdraws_the_yes_before_it(self, world, patient):
        answer(patient, YES)
        assert answer(patient, NO, MANAGER)[0] == 200
        assert standing(patient)["answer"] == "REFUSED"
        assert all(c.get("withdrawnAt") for c in consents(world[0], patient))

    def test_only_the_desk_and_the_manager_record_it(self, world, patient):
        doctor = staff_context(personId="p-doc", roles="CLINICIAN", staffId="s-doc")
        admin = staff_context(personId="p-adm", roles="TENANT_ADMIN", staffId="s-adm")
        assert answer(patient, YES, doctor)[0] == 403
        assert answer(patient, YES, admin)[0] == 403
        assert answer(patient, YES, world[2])[0] == 403

    def test_nobody_answers_for_themselves(self, world, patient):
        person = world[0].get(keys.patient_profile(TENANT, patient))["personId"]
        assert answer(patient, YES, staff_context(personId=person))[0] == 403

    def test_a_guardian_agreed_when_they_took_the_child_on(self, world):
        child = add(world[2])[1]["patientProfileId"]
        assert standing(child)["how"] == "GUARDIAN"
        assert rule(answer(child, NO)[1]) == "AGREED_ALREADY"

    def test_an_account_agreed_when_it_was_made(self, world, patient):
        repository = world[0]
        person = repository.get(keys.patient_profile(TENANT, patient))["personId"]
        repository.update_existing(
            keys.person(person),
            set_values={"termsAcceptedAt": "2026-02-01T08:00:00Z"},
            what="person",
        )
        assert standing(patient) == {
            "answer": "AGREED",
            "how": "ONLINE",
            "at": "2026-02-01T08:00:00Z",
        }
        assert rule(answer(patient, YES)[1]) == "AGREED_ALREADY"
