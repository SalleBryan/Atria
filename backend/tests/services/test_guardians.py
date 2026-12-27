# ruff: noqa: F401, F811  the wired fixture is imported, and pytest passes it by name
"""A child's care in their guardian's hands (FR-ACC-16, FR-PRV-02, FR-REM-03, ADR 0039)."""

from __future__ import annotations

import datetime as dt
import json
from typing import Any

import pytest
from test_appointment_cancel import DOUALA, NOW, START, TENANT, TYPE_ID, staff_context, wired
from test_deletion import FakePool

from atria.core import notices
from atria.data import guardians as store_module
from atria.data import keys
from atria.data.booking import Booking
from atria.data.guardians import Guardians
from atria.data.messages import Messages
from atria.data.people import People
from atria.data.register import Register
from atria.http import audit
from atria.services.booking import appointments as booking_service
from atria.services.identity import children, deletion, purge
from atria.services.identity import handler as identity
from atria.services.notify import sender
from atria.services.patients import register as patients

pytestmark = pytest.mark.usefixtures("table")

# On 1 March 2026: eight years old, seventeen, and eighteen since yesterday.
CHILD, TEEN, GROWN = "2018-01-10", "2008-09-01", "2008-02-28"
MANAGER = staff_context(personId="p-man", roles="CLINIC_MANAGER", staffId="s-man")


def account(people: People, given: str, born: str | None, phone: str, email: str | None) -> dict:
    """Somebody who signed up, and what the authoriser says of them."""
    person, profile = people.create_desk_patient(
        tenant_id=TENANT,
        given_name=given,
        family_name="Ngo",
        phone_e164=phone,
        date_of_birth=born,
        preferred_language="en",
        created_by_person_id="p-seed",
    )
    key = keys.person(person["personId"])
    held = {**(people.repository.get(key) or {}), "cognitoSub": f"sub-{given.lower()}"}
    if email:
        held["email"] = email
    people.repository.put(key, held)
    return {
        "personId": person["personId"],
        "tenantId": TENANT,
        "roles": "PATIENT",
        "patientProfileId": profile["patientProfileId"],
    }


@pytest.fixture
def world(wired, monkeypatch):
    repository, clinician = wired
    people = People(repository)
    pool = FakePool()
    for module in (deletion, purge):
        monkeypatch.setattr(module, "cognito", lambda: pool)
        monkeypatch.setattr(module, "USER_POOL_ID", "pool-1")
    monkeypatch.setattr(identity, "_people", people)
    monkeypatch.setattr(purge, "_people", people)
    monkeypatch.setattr(patients, "repository", lambda: repository)
    # Every store tells the same time as the bookings.
    clock = {"now": NOW}
    monkeypatch.setattr(store_module, "right_now", lambda: clock["now"])
    mother = account(people, "Amina", "1990-05-05", "+237600000001", "amina@example.com")
    return repository, clinician, mother, clock, pool


def call(
    handler,
    method,
    resource,
    context,
    path=None,
    body=None,
    acting_for=None,
):
    result = handler(
        {
            "httpMethod": method,
            "resource": resource,
            "pathParameters": path,
            "headers": {"x-atria-for": acting_for} if acting_for else {},
            "body": json.dumps(body) if body is not None else None,
            "requestContext": {"authorizer": dict(context)},
        },
        None,
    )
    return result["statusCode"], json.loads(str(result["body"]))


def rule(answer: dict) -> Any:
    return (answer.get("error", answer).get("detail") or {}).get("rule")


def add(guardian, born=CHILD, **extra):
    return call(
        identity.handler,
        "POST",
        "/me/children",
        guardian,
        body={
            "givenName": "Junior",
            "familyName": "Ngo",
            "dateOfBirth": born,
            "relation": "PARENT",
            "consent": True,
            **extra,
        },
    )


def book(context, clinician, *, acting_for=None, start=START):
    return call(
        booking_service.handler,
        "POST",
        "/appointments",
        context,
        body={"appointmentTypeId": TYPE_ID, "clinicianProfileId": clinician, "startAt": start},
        acting_for=acting_for,
    )


class TestAGuardianAddsAChild:
    def test_fr_acc_16_a_child_is_a_patient_with_who_agreed_to_it(self, world):
        repository, _clinician, mother, _clock, _pool = world
        status, child = add(mother)
        assert status == 201
        assert child["relation"] == "PARENT"
        assert child["comesOfAgeOn"] == "2036-01-10"
        assert child["hasAccount"] is False
        profile = repository.get(keys.patient_profile(TENANT, child["patientProfileId"]))
        consents = repository.query_partition(
            keys.person(profile["personId"]).pk, sk_prefix="CONSENT#"
        )
        assert {c["purpose"] for c in consents} == {"BOOKING", "REMINDERS"}
        assert {c["grantedByPersonId"] for c in consents} == {mother["personId"]}
        # On the hospital's register like anybody else.
        found = Register(repository).search(TENANT, "Junior")
        assert [e["patientProfileId"] for e in found] == [child["patientProfileId"]]
        _status, listed = call(identity.handler, "GET", "/me/children", mother)
        assert [c["givenName"] for c in listed["children"]] == ["Junior"]
        assert listed["ageOfMajority"] == 18

    @pytest.mark.parametrize(
        ("change", "why"),
        [
            ({"consent": False}, "consent"),
            ({"relation": "NEIGHBOUR"}, "relation"),
            ({"givenName": "J3"}, "givenName"),
            ({"dateOfBirth": "2030-01-01"}, "not possible"),
            ({"dateOfBirth": GROWN}, "of age"),
        ],
    )
    def test_what_is_refused(self, world, change, why):
        _repo, _clinician, mother, _clock, _pool = world
        status, answer = add(mother, **change)
        assert status == 400
        assert why in json.dumps(answer)

    def test_a_guardian_is_of_age_and_says_so(self, world):
        repository, _clinician, _mother, _clock, _pool = world
        people = People(repository)
        teen = account(people, "Sister", TEEN, "+237600000003", None)
        unknown = account(people, "Uncle", None, "+237600000004", None)
        assert rule(add(teen)[1]) == "GUARDIAN_UNDER_AGE"
        assert rule(add(unknown)[1]) == "GUARDIAN_AGE_UNKNOWN"

    def test_the_hospital_says_how_many(self, world):
        repository, _clinician, mother, _clock, _pool = world
        repository.update_existing(
            keys.tenant(TENANT), set_values={"childrenPerGuardian": 1}, what="tenant"
        )
        assert add(mother)[0] == 201
        status, answer = add(mother, givenName="Second")
        assert (status, rule(answer)) == (409, "TOO_MANY_CHILDREN")


class TestBookingForAChild:
    def test_fr_prv_02_the_visit_is_the_childs_and_says_who_booked(self, world):
        repository, clinician, mother, _clock, _pool = world
        child = add(mother)[1]["patientProfileId"]
        status, visit = book(mother, clinician, acting_for=child)
        assert status == 201
        held = repository.get(keys.appointment(TENANT, visit["appointmentId"]))
        assert held["patientProfileId"] == child
        assert held["bookedByPersonId"] == mother["personId"]
        path = {"id": visit["appointmentId"]}
        # Not her own visit, unless she says whom she is acting for.
        assert call(booking_service.handler, "GET", "/appointments/{id}", mother, path)[0] in (
            403,
            404,
        )
        read = call(
            booking_service.handler,
            "GET",
            "/appointments/{id}",
            mother,
            path,
            acting_for=child,
        )
        assert read[0] == 200
        gone = call(
            booking_service.handler,
            "DELETE",
            "/appointments/{id}",
            mother,
            path,
            acting_for=child,
        )
        assert gone[1]["state"] == "PATIENT_CANCELLED"

    def test_nobody_acts_for_somebody_elses_child(self, world):
        repository, clinician, mother, _clock, _pool = world
        child = add(mother)[1]["patientProfileId"]
        stranger = account(People(repository), "Paul", "1980-01-01", "+237600000005", None)
        status, answer = book(stranger, clinician, acting_for=child)
        assert (status, rule(answer)) == (403, "NOT_THEIR_GUARDIAN")
        # Nor for another adult who never asked.
        status, answer = book(mother, clinician, acting_for=stranger["patientProfileId"])
        assert (status, rule(answer)) == (403, "NOT_THEIR_GUARDIAN")

    def test_the_desk_does_not_borrow_the_header(self, world):
        _repo, clinician, mother, _clock, _pool = world
        child = add(mother)[1]["patientProfileId"]
        assert book(staff_context(), clinician, acting_for=child)[0] == 403

    def test_an_account_is_never_somebody_elses(self, world):
        _repo, _clinician, mother, _clock, _pool = world
        child = add(mother)[1]["patientProfileId"]
        for method in ("GET", "DELETE"):
            assert call(identity.handler, method, "/me", mother, acting_for=child)[0] == 400

    def test_a_colleague_acts_for_their_own_child_as_a_parent_only(self, world):
        repository, clinician, mother, _clock, _pool = world
        child = add(mother)[1]["patientProfileId"]
        repository.put(
            keys.staff_membership(TENANT, "s-amina"),
            {"roles": ["RECEPTIONIST"], "status": "ACTIVE"},
        )
        nurse = {**mother, "roles": "PATIENT,RECEPTIONIST", "staffId": "s-amina"}
        nurse["clinicId"] = DOUALA
        visit = book(nurse, clinician, acting_for=child)[1]["appointmentId"]
        path = {"id": visit}
        # The desk's own actions on a visit are not a parent's.
        arrive = "/appointments/{id}/arrive"
        assert (
            call(booking_service.handler, "POST", arrive, nurse, path, {}, acting_for=child)[0]
            == 403
        )

    def test_an_account_says_how_many_children_it_looks_after(self, world):
        """So that the list is asked for only by those who have one."""
        _repository, _clinician, mother, _clock, _pool = world
        assert call(identity.handler, "GET", "/me", mother)[1]["childrenCount"] == 0
        add(mother)
        assert call(identity.handler, "GET", "/me", mother)[1]["childrenCount"] == 1

    def test_fr_acc_16_somebody_under_age_books_once_a_guardian_is_linked(self, world):
        repository, clinician, mother, _clock, _pool = world
        teen = account(People(repository), "Teen", TEEN, "+237600000003", None)
        status, answer = book(teen, clinician)
        assert (status, rule(answer)) == (409, "GUARDIAN_REQUIRED")
        _status, me = call(identity.handler, "GET", "/me", teen)
        assert (me["underAge"], me["guardian"]) == (True, None)

        code = call(identity.handler, "POST", "/me/guardian-code", teen)[1]["code"]
        spoken = f"{code[:4].lower()} {code[4:]}"
        status, linked = call(
            identity.handler,
            "POST",
            "/me/children",
            mother,
            body={"code": spoken, "relation": "PARENT", "consent": True},
        )
        assert (status, linked["givenName"], linked["hasAccount"]) == (201, "Teen", True)
        assert book(teen, clinician)[0] == 201
        _status, me = call(identity.handler, "GET", "/me", teen)
        assert me["guardian"]["givenName"] == "Amina"
        # Once only: the code is spent, and a second guardian is refused.
        again = call(
            identity.handler,
            "POST",
            "/me/children",
            mother,
            body={"code": code, "relation": "PARENT", "consent": True},
        )
        assert again[0] == 404

    def test_a_birthday_is_not_changed_to_be_rid_of_a_guardian(self, world):
        repository, _clinician, mother, _clock, _pool = world
        teen = account(People(repository), "Teen", TEEN, "+237600000003", None)
        code = call(identity.handler, "POST", "/me/guardian-code", teen)[1]["code"]
        call(
            identity.handler,
            "POST",
            "/me/children",
            mother,
            body={"code": code, "relation": "PARENT", "consent": True},
        )
        status, answer = call(
            identity.handler, "PATCH", "/me", teen, body={"dateOfBirth": "1999-01-01"}
        )
        assert (status, rule(answer)) == (409, "HAS_GUARDIAN")

    def test_an_adult_is_given_no_code(self, world):
        _repo, _clinician, mother, _clock, _pool = world
        assert call(identity.handler, "POST", "/me/guardian-code", mother)[0] == 409


class TestComingOfAge:
    def test_from_that_day_the_visits_are_theirs_alone(self, world):
        _repo, clinician, mother, clock, _pool = world
        child = add(mother, born="2008-03-02")[1]
        assert child["comesOfAgeOn"] == "2026-03-02"
        assert book(mother, clinician, acting_for=child["patientProfileId"])[0] == 201
        # Midnight where the hospital is, an hour before midnight in London.
        clock["now"] = dt.datetime(2026, 3, 1, 23, 5, tzinfo=dt.UTC)
        status, answer = book(
            mother, clinician, acting_for=child["patientProfileId"], start="2026-03-05T08:00:00Z"
        )
        assert (status, rule(answer)) == (403, "OF_AGE")
        _status, listed = call(identity.handler, "GET", "/me/children", mother)
        assert listed["children"][0]["ofAge"] is True

    def test_the_desk_gives_them_the_record_with_its_history(self, world):
        repository, clinician, mother, clock, pool = world
        child = add(mother, born="2008-03-02")[1]
        record = child["patientProfileId"]
        visit = book(mother, clinician, acting_for=record)[1]
        clock["now"] = dt.datetime(2026, 3, 3, 9, 0, tzinfo=dt.UTC)
        theirs = account(
            People(repository), "Junior", "2008-03-02", "+237600000009", "junior@example.com"
        )
        audit.begin()
        status, answer = call(
            patients.handler,
            "POST",
            "/patients/{id}/account",
            staff_context(),
            {"id": record},
            {"accountPatientProfileId": theirs["patientProfileId"]},
        )
        assert (status, answer["hasAccount"]) == (200, True)
        resolved = People(repository).resolve("sub-junior")
        assert resolved is not None
        assert resolved.patient_profile_id == record
        assert ("admin_user_global_sign_out", "user-sub-junior") in pool.calls
        # One entry on the register, found by the number they signed up with.
        found = Register(repository).by_phone(TENANT, "+237600000009")
        assert [e["patientProfileId"] for e in found] == [record]
        now_theirs = {**theirs, "patientProfileId": record}
        assert (
            call(
                booking_service.handler,
                "GET",
                "/appointments/{id}",
                now_theirs,
                {"id": visit["appointmentId"]},
            )[0]
            == 200
        )

    def test_an_account_with_a_history_is_not_folded_into_another(self, world):
        repository, clinician, mother, _clock, _pool = world
        record = add(mother, born=TEEN)[1]["patientProfileId"]
        other = account(People(repository), "Paul", "1980-01-01", "+237600000005", None)
        body = {"accountPatientProfileId": other["patientProfileId"]}
        path = {"id": record}

        def join():
            return call(
                patients.handler, "POST", "/patients/{id}/account", staff_context(), path, body
            )

        assert rule(join()[1]) == "NOT_THE_SAME_PERSON"
        assert book(other, clinician)[0] == 201
        assert rule(join()[1]) == "ACCOUNT_IN_USE"


class TestTheDesk:
    def link(self, child, guardian, context=None, **extra):
        return call(
            patients.handler,
            "PUT",
            "/patients/{id}/guardian",
            context or staff_context(),
            {"id": child},
            {
                "guardianPatientProfileId": guardian,
                "relation": "GUARDIAN",
                "consent": True,
                **extra,
            },
        )

    def child_on_paper(self, repository, born=CHILD):
        _person, profile = People(repository).create_desk_patient(
            tenant_id=TENANT,
            given_name="Prince",
            family_name="Mbarga",
            phone_e164="+237600000001",
            date_of_birth=born,
            preferred_language=None,
            created_by_person_id="p-rec",
        )
        return profile["patientProfileId"]

    def test_a_child_the_hospital_knows_is_linked_there_and_shown(self, world):
        repository, clinician, mother, _clock, _pool = world
        child = self.child_on_paper(repository)
        status, near = self.link(child, mother["patientProfileId"])
        assert status == 200
        assert near["guardian"]["givenName"] == "Amina"
        assert book(mother, clinician, acting_for=child)[0] == 201
        _status, record = call(
            patients.handler, "GET", "/patients/{id}", staff_context(), {"id": child}
        )
        assert (record["underAge"], record["guardian"]["relation"]) == (True, "GUARDIAN")
        _status, record = call(
            patients.handler,
            "GET",
            "/patients/{id}",
            staff_context(),
            {"id": mother["patientProfileId"]},
        )
        assert [c["patientProfileId"] for c in record["children"]] == [child]

    def test_the_link_ends_with_a_reason_and_the_consent_with_it(self, world):
        repository, clinician, mother, _clock, _pool = world
        child = self.child_on_paper(repository)
        self.link(child, mother["patientProfileId"])

        def end(**body):
            return call(
                patients.handler,
                "DELETE",
                "/patients/{id}/guardian",
                MANAGER,
                {"id": child},
                body or {},
            )

        assert end()[0] == 400
        status, near = end(reason="The court named another guardian")
        assert (status, near["guardian"]) == (200, None)
        assert rule(book(mother, clinician, acting_for=child)[1]) == "NOT_THEIR_GUARDIAN"
        profile = repository.get(keys.patient_profile(TENANT, child))
        consents = repository.query_partition(
            keys.person(profile["personId"]).pk, sk_prefix="CONSENT#"
        )
        assert consents
        assert all(c.get("withdrawnAt") for c in consents)

    def test_who_may_not(self, world):
        repository, _clinician, mother, _clock, _pool = world
        child = self.child_on_paper(repository)
        doctor = staff_context(personId="p-doc", roles="CLINICIAN", staffId="s-doc")
        assert self.link(child, mother["patientProfileId"], doctor)[0] == 403
        assert self.link(child, mother["patientProfileId"], mother)[0] == 403
        # A colleague does not link their own child.
        herself = staff_context(personId=mother["personId"])
        assert self.link(child, mother["patientProfileId"], herself)[0] == 403

    def test_a_guardian_has_an_account_and_a_grown_patient_needs_none(self, world):
        repository, _clinician, mother, _clock, _pool = world
        child = self.child_on_paper(repository)
        on_paper = self.child_on_paper(repository, born="1985-01-01")
        assert rule(self.link(child, on_paper)[1]) == "GUARDIAN_NO_ACCOUNT"
        assert rule(self.link(on_paper, mother["patientProfileId"])[1]) == "OF_AGE"


class TestAnEnd:
    def test_a_guardian_stops_once_no_visit_is_ahead(self, world):
        _repo, clinician, mother, _clock, _pool = world
        child = add(mother)[1]["patientProfileId"]
        visit = book(mother, clinician, acting_for=child)[1]

        def stop():
            return call(identity.handler, "DELETE", "/me/children/{id}", mother, {"id": child})

        assert rule(stop()[1]) == "VISITS_AHEAD"
        call(
            booking_service.handler,
            "DELETE",
            "/appointments/{id}",
            mother,
            {"id": visit["appointmentId"]},
            acting_for=child,
        )
        assert stop() == (200, {"stopped": True})
        assert call(identity.handler, "GET", "/me/children", mother)[1]["children"] == []

    def test_a_deleted_guardian_leaves_no_child_expecting_a_visit(self, world):
        repository, clinician, mother, _clock, _pool = world
        child = add(mother)[1]["patientProfileId"]
        visit = book(mother, clinician, acting_for=child)[1]
        _status, gone = call(identity.handler, "DELETE", "/me", mother)
        assert gone["cancelledVisits"] == 1
        held = repository.get(keys.appointment(TENANT, visit["appointmentId"]))
        assert "CANCELLED" in held["state"]
        purge.purge(dt.datetime.now(tz=dt.UTC) + dt.timedelta(days=31))
        profile = repository.get(keys.patient_profile(TENANT, child))
        assert "guardianPersonId" not in profile
        # The child's own record is the hospital's, and is still there.
        assert repository.get(keys.person(profile["personId"]))["givenName"] == "Junior"

    def test_a_record_with_no_sign_in_touches_nobody_elses(self, world):
        """The desk wrote a child's record with their mother's number on it."""
        assert deletion.username_of({"phoneE164": "+237600000001", "memberships": []}) is None


class FakeSns:
    def __init__(self) -> None:
        self.sent: list[dict] = []

    def publish(self, **kwargs):
        self.sent.append(kwargs)
        return {"MessageId": "sns-1"}


class FakeSes:
    def __init__(self) -> None:
        self.sent: list[dict] = []

    def send_email(self, **kwargs):
        self.sent.append(kwargs)
        return {"MessageId": "ses-1"}


class TestWhoHears:
    @pytest.fixture
    def post(self, world, monkeypatch):
        repository, clinician, mother, clock, _pool = world
        texts, mails = FakeSns(), FakeSes()
        booking = Booking(repository, clock=lambda: clock["now"])
        monkeypatch.setattr(sender, "_sns", texts)
        monkeypatch.setattr(sender, "_ses", mails)
        monkeypatch.setattr(sender, "_booking", booking)
        monkeypatch.setattr(sender, "_people", People(repository))
        monkeypatch.setattr(sender, "_messages", Messages(repository, clock=lambda: clock["now"]))
        monkeypatch.setattr(sender, "SENDER", "atria@atria.invalid")
        monkeypatch.setattr(sender, "APP_URL", "https://atria.invalid")
        pushed: list[tuple] = []
        monkeypatch.setattr(
            sender.push, "notify", lambda person, **kw: pushed.append((person, kw)) or 1
        )

        def tell(appointment_id, channel):
            texts.sent.clear()
            mails.sent.clear()
            pushed.clear()
            sender.send_notice(
                {
                    "kind": notices.BOOKING_CONFIRMATION,
                    "channel": channel,
                    "tenantId": TENANT,
                    "appointmentId": appointment_id,
                },
                message_id=f"m-{channel}-{clock['now'].timestamp()}",
                queued_at=clock["now"],
            )
            return texts.sent, mails.sent, pushed

        return repository, clinician, mother, clock, tell

    def test_fr_rem_03_the_guardian_does_with_the_childs_name(self, post):
        _repo, clinician, mother, _clock, tell = post
        child = add(mother)[1]["patientProfileId"]
        visit = book(mother, clinician, acting_for=child)[1]["appointmentId"]
        texts, _mails, _pushed = tell(visit, "SMS")
        assert texts[0]["PhoneNumber"] == "+237600000001"
        assert texts[0]["Message"].endswith("Patient Junior.")
        _texts, mails, pushed = tell(visit, "EMAIL")
        assert mails[0]["Destination"] == {"ToAddresses": ["amina@example.com"]}
        words = mails[0]["Content"]["Simple"]["Body"]
        assert "Patient: Junior" in words["Text"]["Data"]
        assert f"/visits/{visit}?for={child}" in words["Html"]["Data"]
        assert pushed[0][0] == mother["personId"]
        assert pushed[0][1]["url"] == f"/visits/{visit}?for={child}"

    def test_her_own_visits_name_nobody(self, post):
        _repo, clinician, mother, _clock, tell = post
        visit = book(mother, clinician)[1]["appointmentId"]
        texts, _mails, _pushed = tell(visit, "SMS")
        assert "Patient" not in texts[0]["Message"]

    def test_from_eighteen_they_hear_themselves_where_they_can(self, post):
        repository, clinician, mother, clock, tell = post
        child = add(mother, born="2008-03-02")[1]["patientProfileId"]
        visit = book(mother, clinician, acting_for=child)[1]["appointmentId"]
        clock["now"] = dt.datetime(2026, 3, 2, 9, 0, tzinfo=dt.UTC)
        # No number of their own yet: better their mother than nobody.
        assert tell(visit, "SMS")[0][0]["PhoneNumber"] == "+237600000001"
        person_id = repository.get(keys.patient_profile(TENANT, child))["personId"]
        repository.update_existing(
            keys.person(person_id), set_values={"phoneE164": "+237600000009"}, what="person"
        )
        clock["now"] += dt.timedelta(minutes=1)
        texts, _mails, _pushed = tell(visit, "SMS")
        assert texts[0]["PhoneNumber"] == "+237600000009"
        assert "Patient" not in texts[0]["Message"]
