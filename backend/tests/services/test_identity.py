"""GET /me returns the caller and what the account may do.

Verifies FR-ACC-13 (a client is told what the signed-in account may do) and the
landing screen per role from the Design Specification.
"""

from __future__ import annotations

import json

import pytest

from atria.core import staff as rules
from atria.data import hospitals, keys
from atria.data.people import People
from atria.http import responses
from atria.services.identity import handler as identity

pytestmark = pytest.mark.usefixtures("table")


@pytest.fixture(autouse=True)
def wired(monkeypatch, repository):
    monkeypatch.setattr(identity, "_people", People(repository))
    return repository


def event(**context: str) -> dict[str, object]:
    base = {
        "personId": "p-1",
        "tenantId": "t-cm-001",
        "roles": "PATIENT",
    }
    base.update(context)
    return {"requestContext": {"authorizer": base}, "httpMethod": "GET", "path": "/me"}


def body_of(result: dict[str, object]) -> dict[str, object]:
    return json.loads(str(result["body"]))


class TestMe:
    def test_a_patient_sees_their_own_scope_only(self):
        result = identity.handler(event(patientProfileId="pp-1"), None)
        assert result["statusCode"] == 200
        body = body_of(result)
        assert body["roles"] == ["PATIENT"]
        assert body["patientProfileId"] == "pp-1"
        assert body["permissions"]["appointment.read"] == "own"
        assert body["landing"] == ["Upcoming visits"]

    def test_a_receptionist_sees_clinic_scope(self):
        result = identity.handler(event(roles="RECEPTIONIST", staffId="s-1", clinicId="c-1"), None)
        body = body_of(result)
        assert body["permissions"]["appointment.read"] == "clinic"
        # The front desk is never granted care context, at any scope.
        assert "care_context.read" not in body["permissions"]
        assert body["landing"] == ["Today at this clinic"]

    def test_several_roles_take_the_widest_scope(self):
        result = identity.handler(
            event(roles="RECEPTIONIST,CLINIC_MANAGER", staffId="s-1", clinicId="c-1"), None
        )
        body = body_of(result)
        assert body["permissions"]["availability.read"] == "clinic"

    def test_an_unverified_phone_is_reported(self):
        result = identity.handler(event(patientProfileId="pp-1"), None)
        assert body_of(result)["phoneVerified"] is False

        verified = identity.handler(event(patientProfileId="pp-1", phoneVerified="true"), None)
        assert body_of(verified)["phoneVerified"] is True

    def test_a_request_with_no_resolved_caller_is_401(self):
        result = identity.handler({"requestContext": {}}, None)
        assert result["statusCode"] == 401
        assert body_of(result)["code"] == "unauthenticated"

    def test_the_response_carries_the_security_headers(self):
        result = identity.handler(event(), None)
        headers = result["headers"]
        assert headers["Cache-Control"] == "no-store"
        assert headers["X-Content-Type-Options"] == "nosniff"
        assert headers["Content-Type"] == responses.JSON_TYPE


class TestErrorHandling:
    def test_an_unexpected_failure_returns_500_and_no_detail(self, monkeypatch):
        def explode(_principal):
            raise RuntimeError("the database is on fire")

        monkeypatch.setattr(identity, "me", explode)
        result = identity.handler(event(patientProfileId="pp-1"), None)
        assert result["statusCode"] == 500
        body = body_of(result)
        assert body["code"] == "internal_error"
        assert "fire" not in json.dumps(body)


class TestNames:
    def test_the_person_record_names_the_caller(self, wired):
        wired.put(
            keys.person("p-1"),
            {
                "type": "PERSON",
                "personId": "p-1",
                "givenName": "Amina",
                "familyName": "Ngo",
                "email": "amina@example.com",
                "phoneE164": "+12025550142",
            },
        )
        body = body_of(identity.handler(event(patientProfileId="pp-1"), None))
        assert (body["givenName"], body["familyName"]) == ("Amina", "Ngo")
        assert (body["email"], body["phoneE164"]) == ("amina@example.com", "+12025550142")

    def test_an_account_with_no_person_record_has_no_names(self):
        body = body_of(identity.handler(event(patientProfileId="pp-1"), None))
        assert body["givenName"] is None
        assert body["familyName"] is None
        assert body["email"] is None


class TestFirstSignIn:
    """An invited account becomes active at its first call, which is how the
    administration console tells who has not signed in yet (FR-ACC-04)."""

    def invited(self, repository):
        account = rules.validate(
            {
                "givenName": "Nadine",
                "familyName": "Fotso",
                "phoneE164": "+12025550181",
                "clinicId": "c-1",
                "roles": ["RECEPTIONIST"],
            },
            current_year=2026,
        )
        person, membership = People(repository).create_staff_account(
            tenant_id="t-cm-001", account=account, cognito_sub="sub-1"
        )
        return person, membership

    def call(self, person, membership):
        return identity.handler(
            event(
                personId=person["personId"],
                roles="RECEPTIONIST",
                staffId=membership["staffMembershipId"],
                clinicId="c-1",
            ),
            None,
        )

    def status(self, repository, membership):
        return People(repository).staff("t-cm-001", membership["staffMembershipId"])["status"]

    def test_the_first_call_marks_an_invited_account_active(self, wired):
        person, membership = self.invited(wired)
        assert membership["status"] == "INVITED"
        assert self.call(person, membership)["statusCode"] == 200
        assert self.status(wired, membership) == "ACTIVE"
        summary = People(wired).person_record(person["personId"])["memberships"][0]
        assert summary["status"] == "ACTIVE"

    def test_a_suspended_account_stays_suspended(self, wired):
        person, membership = self.invited(wired)
        People(wired).set_status(
            tenant_id="t-cm-001", staff_id=membership["staffMembershipId"], status="SUSPENDED"
        )
        self.call(person, membership)
        assert self.status(wired, membership) == "SUSPENDED"

    def test_activating_twice_changes_nothing_the_second_time(self, wired):
        _person, membership = self.invited(wired)
        people = People(wired)
        staff_id = membership["staffMembershipId"]
        assert people.activate(tenant_id="t-cm-001", staff_id=staff_id) is True
        assert people.activate(tenant_id="t-cm-001", staff_id=staff_id) is False


class TestEditingOneself:
    """A person changes their own name, date of birth and language; the
    email only as Cognito verified it (2026-09-28)."""

    @pytest.fixture
    def amina(self, wired):
        wired.put(
            keys.tenant("t-cm-001"),
            {"type": "TENANT", "tenantId": "t-cm-001", "regionPackCode": "CM"},
        )
        wired.put(
            keys.person("p-1"),
            {
                "type": "PERSON",
                "personId": "p-1",
                "cognitoSub": "sub-1",
                "givenName": "Amina",
                "familyName": "Ngo",
                "email": "amina@example.com",
                "phoneE164": "+12025550142",
            },
        )
        wired.put(
            keys.patient_profile("t-cm-001", "pp-1"),
            {
                "type": "PATIENT_PROFILE",
                "patientProfileId": "pp-1",
                "personId": "p-1",
                "patientNumber": "RHB-000001",
            },
        )
        return wired

    def call(self, method, resource, body=None, **context):
        base = {"patientProfileId": "pp-1"}
        base.update(context)
        e = event(**base)
        e.update(
            httpMethod=method,
            resource=resource,
            body=json.dumps(body) if body is not None else None,
        )
        return identity.handler(e, None)

    def test_what_the_record_lacks_is_named(self, amina):
        found = body_of(self.call("GET", "/me"))
        assert found["missing"] == ["dateOfBirth", "terms"]

    def test_a_google_patient_completes_their_record(self, amina):
        person = amina.get(keys.person("p-1"))
        amina.put(keys.person("p-1"), {k: v for k, v in person.items() if k != "phoneE164"})
        assert body_of(self.call("GET", "/me"))["missing"] == ["phone", "dateOfBirth", "terms"]
        result = self.call(
            "PATCH",
            "/me",
            {"phoneE164": "+12025550199", "dateOfBirth": "1990-04-02", "acceptTerms": True},
        )
        assert result["statusCode"] == 200, result
        assert body_of(self.call("GET", "/me"))["missing"] == []
        saved = amina.get(keys.person("p-1"))
        assert saved["phoneE164"] == "+12025550199"
        assert "phoneVerifiedAt" not in saved
        assert saved["termsVersion"]

    def test_a_verified_mobile_is_not_changed_here(self, amina):
        person = amina.get(keys.person("p-1"))
        amina.put(keys.person("p-1"), {**person, "phoneVerifiedAt": "2026-09-01T10:00:00Z"})
        assert self.call("PATCH", "/me", {"phoneE164": "+12025550199"})["statusCode"] == 409

    def test_a_mobile_must_be_international(self, amina):
        assert self.call("PATCH", "/me", {"phoneE164": "0670000000"})["statusCode"] == 400

    def test_the_name_and_language_change(self, amina):
        found = body_of(
            self.call("PATCH", "/me", {"familyName": "Ngo Mbe", "preferredLanguage": "fr"})
        )
        assert (found["familyName"], found["preferredLanguage"]) == ("Ngo Mbe", "fr")

    def test_the_desk_finds_the_new_name(self, amina):
        from atria.data.register import Register

        # A name the old one is not the start of: the search matches how words begin.
        self.call("PATCH", "/me", {"givenName": "Mariam"})
        found = Register(amina).search("t-cm-001", "mariam")
        assert [e["patientProfileId"] for e in found] == ["pp-1"]
        assert Register(amina).search("t-cm-001", "amina ngo") == []

    def test_the_name_change_updates_cognito_attributes(self, amina, monkeypatch):
        from atria.services.identity import handler

        person = amina.get(keys.person("p-1"))
        amina.put(keys.person("p-1"), {**person, "cognitoSub": "sub-amina"})
        calls = []

        class MockCognito:
            def admin_update_user_attributes(self, **kwargs):
                calls.append(kwargs)

        monkeypatch.setattr(handler, "cognito", lambda: MockCognito())
        monkeypatch.setattr(handler, "USER_POOL_ID", "us-east-1_pool")

        res = self.call("PATCH", "/me", {"givenName": "Tracy", "familyName": "Nzume"})
        assert res["statusCode"] == 200
        assert len(calls) == 1
        attrs = {a["Name"]: a["Value"] for a in calls[0]["UserAttributes"]}
        assert attrs["given_name"] == "Tracy"
        assert attrs["family_name"] == "Nzume"
        assert attrs["name"] == "Tracy Nzume"

    def test_staff_name_change_updates_staff_directory_sort(self, amina, monkeypatch):
        # Create staff membership
        staff_key = keys.staff_membership("t-cm-001", "s-1")
        amina.put(
            staff_key,
            {
                "type": "STAFF_MEMBERSHIP",
                "staffMembershipId": "s-1",
                "tenantId": "t-cm-001",
                "personId": "p-1",
                "roles": ["CLINICIAN"],
                "directorySort": "initial#sort",
            },
        )
        clinician_key = keys.clinician_profile("t-cm-001", "s-1")
        amina.put(
            clinician_key,
            {
                "type": "CLINICIAN_PROFILE",
                "clinicianProfileId": "s-1",
                "tenantId": "t-cm-001",
                "givenName": "Old",
                "familyName": "Name",
                "registrationYear": 2020,
                "directorySort": "2020#Name#s-1",
            },
        )
        # Call PATCH /me with staff context
        res = self.call(
            "PATCH",
            "/me",
            {"givenName": "Tracy", "familyName": "Nzume"},
            roles="CLINICIAN",
            staffId="s-1",
        )
        assert res["statusCode"] == 200
        updated_membership = amina.get(staff_key)
        assert updated_membership["directorySort"] == "nzume#tracy#s-1"
        updated_clinician = amina.get(clinician_key)
        assert updated_clinician["givenName"] == "Tracy"
        assert updated_clinician["familyName"] == "Nzume"
        assert updated_clinician["directorySort"] == "2020#Nzume#s-1"

    @pytest.mark.parametrize(
        "body",
        [
            {"givenName": "R2D2"},
            {"dateOfBirth": "2999-01-01"},
            {"preferredLanguage": "de"},
            {"email": "x@y.z"},
        ],
    )
    def test_what_is_refused(self, amina, body):
        assert self.call("PATCH", "/me", body)["statusCode"] == 400

    def test_the_email_is_taken_only_once_verified(self, amina, monkeypatch):
        class Pool:
            verified = "false"

            def admin_get_user(self, **_):
                return {
                    "UserAttributes": [
                        {"Name": "email", "Value": "new@example.com"},
                        {"Name": "email_verified", "Value": self.verified},
                    ]
                }

        pool = Pool()
        monkeypatch.setattr(identity, "_cognito", pool)
        assert self.call("POST", "/me/email")["statusCode"] == 409
        pool.verified = "true"
        assert body_of(self.call("POST", "/me/email"))["email"] == "new@example.com"


class TestAStaffMobile:
    """A colleague with no email signs in with their mobile, so both change or neither."""

    class Pool:
        def __init__(self, code: str | None = None) -> None:
            self.code = code
            self.calls: list[dict] = []

        def admin_update_user_attributes(self, **kwargs) -> None:
            if self.code:
                error = RuntimeError(self.code)
                error.response = {"Error": {"Code": self.code}}
                raise error
            self.calls.append(kwargs)

    def change(self, wired, monkeypatch, pool):
        wired.put(
            keys.person("p-1"),
            {
                "type": "PERSON",
                "personId": "p-1",
                "cognitoSub": "sub-1",
                "phoneE164": "+12025550142",
            },
        )
        monkeypatch.setattr(identity, "USER_POOL_ID", "pool")
        monkeypatch.setattr(identity, "cognito", lambda: pool)
        request = {
            **event(roles="RECEPTIONIST", staffId="s-1", clinicId="c-1"),
            "httpMethod": "PATCH",
            "resource": "/me",
            "body": json.dumps({"phoneE164": "+12025550199"}),
        }
        return identity.handler(request, None)

    def test_the_sign_in_changes_with_the_record(self, wired, monkeypatch):
        pool = self.Pool()
        assert self.change(wired, monkeypatch, pool)["statusCode"] == 200
        assert pool.calls[0]["Username"] == "sub-1"
        assert {"Name": "phone_number", "Value": "+12025550199"} in pool.calls[0]["UserAttributes"]
        assert wired.get(keys.person("p-1"))["phoneE164"] == "+12025550199"

    @pytest.mark.parametrize(("code", "status"), [("AliasExistsException", 409), ("Other", 500)])
    def test_a_number_that_cannot_be_moved_changes_nothing(self, wired, monkeypatch, code, status):
        refused = self.change(wired, monkeypatch, self.Pool(code))
        assert refused["statusCode"] == status
        assert wired.get(keys.person("p-1"))["phoneE164"] == "+12025550142"


class TestWhichHospital:
    """ADR 0049: the hospital's name, for its own people and for a join code."""

    def named(self, repository, **fields):
        item = {"tenantId": "t-cm-001", "name": "Practice Hospital", "status": "ACTIVE"}
        repository.put(keys.tenant("t-cm-001"), {**item, **hospitals.listing("t-cm-001"), **fields})

    def ask(self, code):
        # As API Gateway sends it with no account: no caller at all.
        request = {
            "requestContext": {},
            "httpMethod": "GET",
            "resource": "/hospitals/{code}",
            "pathParameters": {"code": code},
        }
        return identity.handler(request, None)

    def test_the_caller_is_told_their_own_hospital(self, wired):
        self.named(wired)
        wired.put(keys.person("p-1"), {"personId": "p-1", "givenName": "Amina"})
        body = body_of(identity.handler(event(patientProfileId="pp-1"), None))
        assert body["hospitalName"] == "Practice Hospital"
        assert "qualityProgramme" not in body

    def test_a_code_answers_with_the_name_alone(self, wired):
        self.named(wired, joinCode="K7XQM2PA")
        answer = self.ask("k7xq m2pa")
        assert answer["statusCode"] == 200
        assert body_of(answer) == {"name": "Practice Hospital"}

    @pytest.mark.parametrize("code", ["K7XQM2PB", "K7X", "", "K7XQM2PAK7XQM2PA"])
    def test_any_other_code_is_not_found(self, wired, code):
        self.named(wired, joinCode="K7XQM2PA")
        assert self.ask(code)["statusCode"] in (400, 404)

    def test_a_hospital_that_is_closed_takes_nobody(self, wired):
        self.named(wired, joinCode="K7XQM2PA", status="SUSPENDED")
        assert self.ask("K7XQM2PA")["statusCode"] == 404

    def test_a_new_code_has_no_look_alikes(self):
        code = hospitals.new_join_code()
        assert hospitals.tidy(code) == code
        assert len(code) == hospitals.CODE_LENGTH
        assert not set(code) & set("01OIL")
