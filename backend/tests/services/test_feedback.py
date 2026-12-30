# ruff: noqa: F401, F811  the wired fixture is imported, and pytest passes it by name
"""What patients say of their visits, and who reads it (FR-DIR-09, ADR 0011, ADR 0041)."""

from __future__ import annotations

import datetime as dt
import json
from typing import Any

import pytest
from test_appointment_cancel import DOUALA, NOW, TENANT, wired
from test_guardians import account, call, rule, world

from atria.core import audited
from atria.core import feedback as rules
from atria.core.errors import Invalid
from atria.data import keys
from atria.data.people import People
from atria.services.booking import appointments as service
from atria.services.identity import handler as identity
from atria.services.identity import purge

pytestmark = pytest.mark.usefixtures("table")

AKWA = "c-akwa-01"
DONE = NOW - dt.timedelta(days=1)
GOOD = {"waitingScore": 4, "clarityScore": 5, "respectScore": 5, "wouldReturn": True}


def z(at: dt.datetime) -> str:
    return at.strftime("%Y-%m-%dT%H:%M:%SZ")


def staff(role: str, staff_id: str, clinic: str | None = DOUALA) -> dict[str, Any]:
    return {
        "personId": f"p-{staff_id}",
        "tenantId": TENANT,
        "roles": role,
        "staffId": staff_id,
        "clinicId": clinic or "",
    }


MANAGER = staff("CLINIC_MANAGER", "s-man")
ADMIN = staff("TENANT_ADMIN", "s-adm", None) | {"secondFactor": "true"}


@pytest.fixture
def hospital(world):
    """The quality programme on, one doctor, and a way to have a visit over."""
    repository, clinician, mother, _clock, _pool = world
    set_tenant(repository, qualityProgrammeEnabled=True)
    made = {"n": 0}

    def visit(patient=mother, *, ended=DONE, state="COMPLETED", clinic=DOUALA, doctor=clinician):
        made["n"] += 1
        name = f"a-fb-{made['n']}"
        repository.put(
            keys.appointment(TENANT, name),
            {
                "type": "APPOINTMENT",
                "appointmentId": name,
                "tenantId": TENANT,
                "clinicId": clinic,
                "patientProfileId": patient["patientProfileId"],
                "clinicianProfileId": doctor,
                "appointmentTypeId": "t-1",
                "reference": f"APT-{made['n']}",
                "startAt": z(ended - dt.timedelta(minutes=20)),
                "endAt": z(ended),
                "state": state,
                **({"completedAt": z(ended)} if state == "COMPLETED" else {}),
            },
        )
        return name

    return repository, clinician, mother, visit


def set_tenant(repository, **changes) -> None:
    repository.update_existing(keys.tenant(TENANT), set_values=changes, what="tenant")


def give(who, visit_id, acting_for=None, **said):
    return call(
        service.handler,
        "POST",
        "/appointments/{id}/feedback",
        who,
        path={"id": visit_id},
        body={**GOOD, **said},
        acting_for=acting_for,
    )


def own(who, visit_id):
    return call(service.handler, "GET", "/appointments/{id}/feedback", who, path={"id": visit_id})


def read(who, **query):
    result = service.handler(
        {
            "httpMethod": "GET",
            "resource": "/feedback",
            "headers": {},
            "queryStringParameters": query or None,
            "requestContext": {"authorizer": dict(who)},
        },
        None,
    )
    return result["statusCode"], json.loads(str(result["body"]))


class TestGivingIt:
    def test_fr_dir_09_a_patient_answers_once_for_a_visit_they_came_to(self, hospital):
        repository, _doctor, mother, visit = hospital
        name = visit()
        status, answer = give(mother, name, comment="  Kind and clear. ")
        assert status == 201
        assert answer["given"]["comment"] == "Kind and clear."
        assert answer["until"] is None
        assert rule(give(mother, name)[1]) == "ANSWERED"
        assert repository.get(keys.appointment(TENANT, name))["feedbackAt"] == z(NOW)
        consents = repository.query_partition(keys.person(mother["personId"]).pk)
        assert [c["purpose"] for c in consents if c.get("type") == "CONSENT_RECORD"] == ["FEEDBACK"]

    @pytest.mark.parametrize("state", ["BOOKED", "NO_SHOW", "PATIENT_CANCELLED", "IN_CONSULTATION"])
    def test_a_visit_nobody_was_seen_at_asks_nothing(self, hospital, state):
        _repository, _doctor, mother, visit = hospital
        assert rule(give(mother, visit(state=state))[1]) == "NOT_ASKED"

    def test_it_opens_at_the_scheduled_end_and_closes_after_the_window(self, hospital):
        repository, _doctor, mother, visit = hospital
        early = visit(ended=NOW + dt.timedelta(minutes=5))
        assert rule(give(mother, early)[1]) == "TOO_EARLY"
        assert rule(give(mother, visit(ended=NOW - dt.timedelta(days=14)))[1]) == "TOO_LATE"
        set_tenant(repository, feedbackWindowDays=30)
        assert give(mother, visit(ended=NOW - dt.timedelta(days=14)))[0] == 201

    def test_with_the_programme_off_nothing_is_asked(self, hospital):
        repository, _doctor, mother, visit = hospital
        set_tenant(repository, qualityProgrammeEnabled=False)
        name = visit()
        assert rule(give(mother, name)[1]) == "NOT_ASKED"
        shown = call(service.handler, "GET", "/appointments/{id}", mother, path={"id": name})[1]
        assert shown["feedbackUntil"] is None

    def test_the_patients_list_says_which_visits_may_still_be_spoken_of(self, hospital):
        _repository, _doctor, mother, visit = hospital
        asked, answered = visit(), visit()
        give(mother, answered)
        shown = call(service.handler, "GET", "/patients/me/appointments", mother)[1]
        until = {a["appointmentId"]: a["feedbackUntil"] for a in shown["appointments"]}
        assert until[asked] == z(DONE + dt.timedelta(days=14))
        assert until[answered] is None

    def test_a_patient_reads_back_what_they_said(self, hospital):
        _repository, _doctor, mother, visit = hospital
        name = visit()
        waiting = {"appointmentId": name, "until": z(DONE + dt.timedelta(days=14)), "given": None}
        assert own(mother, name) == (200, waiting)
        said = give(mother, name, comment="Kind and clear.")[1]
        assert own(mother, name) == (200, said)
        assert said["given"] == {
            **GOOD,
            "comment": "Kind and clear.",
            "flagged": False,
            "submittedAt": z(NOW),
        }

    def test_nobody_reads_back_somebody_elses(self, hospital):
        repository, doctor, mother, visit = hospital
        other = account(People(repository), "Paul", "1980-01-01", "+237677000002", None)
        name = visit()
        give(mother, name, comment="For the hospital only.")
        for who in (other, staff("CLINICIAN", doctor), MANAGER, ADMIN):
            status, answer = own(who, name)
            assert status == 403
            assert "For the hospital only." not in json.dumps(answer)
        assert own(mother, "a-nowhere")[0] == 404

    def test_nobody_answers_for_somebody_else(self, hospital):
        repository, _doctor, _mother, visit = hospital
        other = account(People(repository), "Paul", "1980-01-01", "+237677000002", None)
        name = visit()
        assert give(other, name)[0] == 403
        assert give(MANAGER, name)[0] == 403

    @pytest.mark.parametrize(
        "bad",
        [
            {"waitingScore": 0},
            {"clarityScore": 6},
            {"respectScore": "5"},
            {"respectScore": True},
            {"wouldReturn": None},
            {"flagged": True},
            {"comment": "x" * 1001},
        ],
    )
    def test_an_answer_out_of_bounds_is_refused_by_field(self, bad):
        with pytest.raises(Invalid) as refused:
            rules.answers({**GOOD, **bad})
        assert refused.value.detail["field"] in {*bad, "comment"}


class TestReadingIt:
    def many(self, hospital, number: int, **said):
        _repository, _doctor, mother, visit = hospital
        return [give(mother, visit(), **said) and None for _ in range(number)]

    def test_too_few_answers_make_no_average_for_anybody(self, hospital):
        self.many(hospital, 4, comment="Too long a wait")
        doctor = staff("CLINICIAN", hospital[1])
        for who in (doctor, MANAGER, ADMIN):
            total = read(who)[1]["total"]
            assert (total["answers"], total["enough"], total["waitingScore"]) == (4, False, None)
        assert read(doctor)[1]["comments"] == []

    def test_a_clinician_reads_their_own_figures_with_nobody_named(self, hospital):
        _repository, clinician, mother, visit = hospital
        self.many(hospital, 5, comment="Clear")
        give(mother, visit(), flagged=True, comment="She shouted at me", respectScore=1)
        give(mother, visit(doctor="s-other"), comment="About a colleague")
        status, shown = read(staff("CLINICIAN", clinician))
        assert status == 200
        assert shown["comments"] == ["Clear"] * 5
        assert shown["total"]["answers"] == 6
        assert shown["total"]["waitingScore"] == 4.0
        text = str(shown)
        for hidden in ("shouted", "colleague", "APT-", "a-fb-", mother["patientProfileId"]):
            assert hidden not in text
        assert "concerns" not in shown
        assert read(staff("CLINICIAN", clinician), clinicianId="s-other")[0] == 403

    def test_a_manager_reads_their_units_figures_and_its_concerns(self, hospital):
        _repository, clinician, mother, visit = hospital
        self.many(hospital, 5, comment="Clear")
        give(mother, visit(), flagged=True, comment="The floor was wet")
        give(mother, visit(clinic=AKWA), flagged=True, comment="Elsewhere")
        shown = read(MANAGER)[1]
        assert [c["comment"] for c in shown["concerns"]] == ["The floor was wet"]
        assert shown["concerns"][0]["appointmentId"].startswith("a-fb-")
        assert [c["clinicianProfileId"] for c in shown["clinicians"]] == [clinician]
        assert shown["clinicians"][0]["name"]
        assert "comments" not in shown
        assert read(MANAGER, clinicId=AKWA)[0] == 403

    def test_the_administrator_reads_every_unit(self, hospital):
        _repository, _clinician, mother, visit = hospital
        self.many(hospital, 1, comment="Clear")
        give(mother, visit(clinic=AKWA), flagged=True, comment="Elsewhere")
        shown = read(ADMIN)[1]
        assert {u["clinicId"] for u in shown["units"]} == {DOUALA, AKWA}
        assert shown["comments"] == ["Clear"]
        assert len(shown["concerns"]) == 1

    def test_the_front_desk_and_patients_read_none(self, hospital):
        assert read(staff("RECEPTIONIST", "s-rec"))[0] == 403
        assert read(hospital[2])[0] == 403

    def test_the_period_is_the_days_of_the_visits(self, hospital):
        self.many(hospital, 1)
        day = DONE.date().isoformat()
        assert read(ADMIN, **{"from": day, "to": day})[1]["total"]["answers"] == 1
        before = (DONE.date() - dt.timedelta(days=1)).isoformat()
        assert read(ADMIN, **{"from": before, "to": before})[1]["total"]["answers"] == 0
        assert read(ADMIN, **{"from": "2020-01-01", "to": day})[0] == 400

    def test_ratings_reach_no_list_a_patient_sees(self, hospital):
        """ADR 0011: the answers are on the visit and in their own rows, and nowhere else."""
        repository, clinician, _mother, _visit = hospital
        before = repository.get(keys.clinician_profile(TENANT, clinician))
        self.many(hospital, 6)
        assert repository.get(keys.clinician_profile(TENANT, clinician)) == before


def test_staff_are_told_whether_patients_are_asked_and_patients_are_not(hospital):
    """The console offers the page only where there is something to read."""
    repository, _clinician, mother, _visit = hospital
    person = MANAGER["personId"]
    repository.put(keys.person(person), {"type": "PERSON", "personId": person, "givenName": "A"})
    assert call(identity.handler, "GET", "/me", MANAGER)[1]["qualityProgramme"] is True
    set_tenant(repository, qualityProgrammeEnabled=False)
    assert call(identity.handler, "GET", "/me", MANAGER)[1]["qualityProgramme"] is False
    assert "qualityProgramme" not in call(identity.handler, "GET", "/me", mother)[1]


class TestAConcern:
    def test_it_is_looked_into_once_and_that_is_on_the_record(self, hospital):
        _repository, _clinician, mother, visit = hospital
        name = visit()
        give(mother, name, flagged=True, comment="The floor was wet")
        close = lambda who: call(  # noqa: E731
            service.handler, "POST", "/feedback/{id}/handled", who, path={"id": name}
        )
        assert close(staff("RECEPTIONIST", "s-rec"))[0] == 403
        assert close(staff("CLINIC_MANAGER", "s-far", AKWA))[0] == 403
        assert close(MANAGER)[0] == 200
        assert rule(close(ADMIN)[1]) == "HANDLED"
        assert read(MANAGER)[1]["concerns"][0]["handledAt"] == z(NOW)

    def test_nobody_reads_or_closes_a_concern_about_themselves(self, hospital):
        repository, clinician, mother, visit = hospital
        repository.update_existing(
            keys.staff_membership(TENANT, clinician),
            set_values={"roles": ["CLINICIAN", "CLINIC_MANAGER"]},
            what="staff",
        )
        name = visit()
        give(mother, name, flagged=True, comment="Rude")
        self_run = staff("CLINICIAN,CLINIC_MANAGER", clinician)
        assert read(self_run)[1]["concerns"] == []
        refused = call(
            service.handler, "POST", "/feedback/{id}/handled", self_run, path={"id": name}
        )
        assert rule(refused[1]) == "OWN_CONCERN"
        assert len(read(ADMIN)[1]["concerns"]) == 1

    def test_an_answer_with_no_concern_cannot_be_closed(self, hospital):
        _repository, _clinician, mother, visit = hospital
        name = visit()
        give(mother, name)
        assert (
            call(service.handler, "POST", "/feedback/{id}/handled", MANAGER, path={"id": name})[0]
            == 404
        )


@pytest.mark.parametrize("route", [("GET", "/feedback"), ("POST", "/feedback/{id}/handled")])
def test_reading_and_closing_a_concern_are_in_the_audit_log(route):
    assert audited.ROUTES[route].patient_data


def test_an_erased_account_leaves_its_scores_and_takes_its_words(hospital):
    repository, _clinician, mother, visit = hospital
    name = visit()
    give(mother, name, comment="My sister Ngo came with me")
    purge.purge_patient(
        {
            "tenantId": TENANT,
            "subjectId": mother["patientProfileId"],
            "personId": mother["personId"],
        },
        at=z(NOW),
    )
    row = repository.get(keys.feedback(TENANT, name))
    assert (row["comment"], int(row["waitingScore"])) == ("", 4)
