"""Only a tenant administrator provisions staff, and nothing is half made.

Verifies FR-ACC-03 and FR-ACC-04 (staff accounts are created by a tenant
administrator, never by self-registration), FR-ACC-09 (staff act only within
their scope) and FR-ACC-18 (a role change applies at the next sign-in).

The pool and the table are both moto here, so the two-step write and its
rollback are exercised rather than mocked away.
"""

from __future__ import annotations

import datetime as dt
import json

import boto3
import pytest

from atria.data import keys
from atria.data.people import People
from atria.data.repository import Repository
from atria.http import paging
from atria.services.identity import staff as service

TENANT = "t-cm-001"
CLINIC = "c-douala-01"

BODY = {
    "givenName": "Amina",
    "familyName": "Ngo",
    "phoneE164": "+237600000001",
    "clinicId": CLINIC,
    "roles": ["RECEPTIONIST"],
}


@pytest.fixture
def pool(aws_credentials):
    from moto import mock_aws

    with mock_aws():
        client = boto3.client("cognito-idp", region_name="us-east-1")
        created = client.create_user_pool(PoolName="atria-test-users")
        yield created["UserPool"]["Id"]


@pytest.fixture
def wired(monkeypatch, repository, pool):
    """Point the service at the moto table and the moto pool."""
    monkeypatch.setattr(service, "USER_POOL_ID", pool)
    monkeypatch.setattr(service, "_people", People(repository))
    for tenant in (TENANT, "t-other"):
        repository.put(
            keys.clinic(tenant, CLINIC),
            {"type": "CLINIC", "tenantId": tenant, "clinicId": CLINIC, "name": "Medical Unit"},
        )
    return repository


def admin_event(method: str, resource: str, body: object = None, **path: str) -> dict[str, object]:
    return {
        "httpMethod": method,
        "resource": resource,
        "pathParameters": path or None,
        "body": json.dumps(body) if body is not None else None,
        "requestContext": {
            "authorizer": {
                "personId": "p-admin",
                "tenantId": TENANT,
                "roles": "TENANT_ADMIN",
                "staffId": "s-admin",
            }
        },
    }


def body_of(result: dict[str, object]) -> dict[str, object]:
    return json.loads(str(result["body"]))


class TestCreate:
    def test_an_administrator_creates_an_account(self, wired):
        result = service.handler(admin_event("POST", "/admin/staff", BODY), None)
        assert result["statusCode"] == 201
        created = body_of(result)
        assert created["roles"] == ["RECEPTIONIST"]
        assert created["clinicId"] == CLINIC
        assert created["status"] == "INVITED"
        assert created["staffId"]

    def test_the_temporary_password_is_returned_once_and_not_the_account_secret(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        # The administrator has to pass it on, so it is in the response, but it
        # is the only place it appears: nothing stores or logs it.
        assert len(str(created["temporaryPassword"])) >= 12
        assert created["signInName"] == BODY["phoneE164"]

    def test_the_account_exists_in_the_pool(self, wired, pool):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        client = boto3.client("cognito-idp", region_name="us-east-1")
        user = client.admin_get_user(UserPoolId=pool, Username=str(created["signInName"]))
        assert user["Username"]

    def test_the_new_account_can_be_resolved_at_sign_in(self, wired, pool):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        client = boto3.client("cognito-idp", region_name="us-east-1")
        user = client.admin_get_user(UserPoolId=pool, Username=str(created["signInName"]))
        subject = next(a["Value"] for a in user["UserAttributes"] if a["Name"] == "sub")
        resolved = People(Repository(table=wired._table)).resolve(subject)
        assert resolved is not None
        assert resolved.roles == ("RECEPTIONIST",)
        assert resolved.clinic_id == CLINIC

    def test_a_second_account_with_the_same_phone_number_is_a_conflict(self, wired):
        first = service.handler(admin_event("POST", "/admin/staff", BODY), None)
        assert first["statusCode"] == 201
        second = service.handler(admin_event("POST", "/admin/staff", BODY), None)
        assert second["statusCode"] == 409
        assert body_of(second)["code"] == "conflict"

    def test_a_receptionist_cannot_create_an_account(self, wired):
        event = admin_event("POST", "/admin/staff", BODY)
        event["requestContext"]["authorizer"]["roles"] = "RECEPTIONIST"
        result = service.handler(event, None)
        assert result["statusCode"] == 403
        assert body_of(result)["detail"] == {"permission": "staff.create"}

    def test_a_clinician_cannot_create_an_account(self, wired):
        event = admin_event("POST", "/admin/staff", BODY)
        event["requestContext"]["authorizer"]["roles"] = "CLINICIAN"
        assert service.handler(event, None)["statusCode"] == 403

    def test_a_patient_cannot_create_an_account(self, wired):
        # FR-ACC-03: self-registration exists for patients only, and it does
        # not run through here.
        event = admin_event("POST", "/admin/staff", BODY)
        event["requestContext"]["authorizer"]["roles"] = "PATIENT"
        assert service.handler(event, None)["statusCode"] == 403

    def test_a_bad_body_is_a_400_with_what_is_missing(self, wired):
        body = {k: v for k, v in BODY.items() if k != "clinicId"}
        result = service.handler(admin_event("POST", "/admin/staff", body), None)
        assert result["statusCode"] == 400
        assert "clinicId" in body_of(result)["detail"]["missing"]

    def test_no_body_is_a_400(self, wired):
        assert service.handler(admin_event("POST", "/admin/staff"), None)["statusCode"] == 400

    def test_a_failed_record_write_removes_the_pool_account(self, wired, pool, monkeypatch):
        """Nothing half made: the pool account goes back if the table write fails."""

        def explode(**_kwargs):
            raise RuntimeError("table unavailable")

        monkeypatch.setattr(service.people(), "create_staff_account", explode)
        result = service.handler(admin_event("POST", "/admin/staff", BODY), None)
        assert result["statusCode"] == 500

        client = boto3.client("cognito-idp", region_name="us-east-1")
        with pytest.raises(client.exceptions.UserNotFoundException):
            client.admin_get_user(UserPoolId=pool, Username=str(BODY["phoneE164"]))


class TestRolesChange:
    def test_roles_are_changed_and_the_caller_is_told_when_it_applies(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        staff_id = str(created["staffId"])
        result = service.handler(
            admin_event(
                "PATCH",
                "/admin/staff/{id}/roles",
                {"roles": ["RECEPTIONIST", "CLINIC_MANAGER"]},
                id=staff_id,
            ),
            None,
        )
        assert result["statusCode"] == 200
        changed = body_of(result)
        assert changed["roles"] == ["RECEPTIONIST", "CLINIC_MANAGER"]
        assert "next sign-in" in str(changed["note"])

    def test_the_patient_role_cannot_be_granted_to_a_staff_account(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        result = service.handler(
            admin_event(
                "PATCH",
                "/admin/staff/{id}/roles",
                {"roles": ["PATIENT"]},
                id=str(created["staffId"]),
            ),
            None,
        )
        assert result["statusCode"] == 400

    def test_an_account_in_another_tenant_is_not_found(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        event = admin_event(
            "PATCH", "/admin/staff/{id}/roles", {"roles": ["CLINICIAN"]}, id=str(created["staffId"])
        )
        event["requestContext"]["authorizer"]["tenantId"] = "t-other"
        result = service.handler(event, None)
        assert result["statusCode"] == 404

    def test_a_receptionist_cannot_change_roles(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        event = admin_event(
            "PATCH", "/admin/staff/{id}/roles", {"roles": ["CLINICIAN"]}, id=str(created["staffId"])
        )
        event["requestContext"]["authorizer"]["roles"] = "RECEPTIONIST"
        assert service.handler(event, None)["statusCode"] == 403


class TestSuspend:
    def test_suspending_sets_the_status_and_says_sessions_are_revoked(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        result = service.handler(
            admin_event("POST", "/admin/staff/{id}/suspend", id=str(created["staffId"])), None
        )
        assert result["statusCode"] == 200
        suspended = body_of(result)
        assert suspended["status"] == "SUSPENDED"
        assert suspended["sessionsEnded"] is True
        assert suspended["visitsAhead"] == 0

    def test_a_suspended_account_no_longer_resolves_to_its_roles(self, wired, pool):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        service.handler(
            admin_event("POST", "/admin/staff/{id}/suspend", id=str(created["staffId"])), None
        )
        client = boto3.client("cognito-idp", region_name="us-east-1")
        user = client.admin_get_user(UserPoolId=pool, Username=str(created["signInName"]))
        subject = next(a["Value"] for a in user["UserAttributes"] if a["Name"] == "sub")
        resolved = People(Repository(table=wired._table)).resolve(subject)
        assert resolved is not None
        assert resolved.roles == ()

    def test_a_clinic_manager_cannot_suspend(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        event = admin_event("POST", "/admin/staff/{id}/suspend", id=str(created["staffId"]))
        event["requestContext"]["authorizer"]["roles"] = "CLINIC_MANAGER"
        assert service.handler(event, None)["statusCode"] == 403


def make(body=None, **overrides) -> str:
    made = service.handler(
        admin_event("POST", "/admin/staff", {**(body or BODY), **overrides}), None
    )
    assert made["statusCode"] == 201, made["body"]
    return str(body_of(made)["staffId"])


def act(staff_id: str, what: str, *, as_staff: str = "s-admin", body: object = None):
    method = "PATCH" if what == "roles" else "GET" if what == "visits" else "POST"
    event = admin_event(method, f"/admin/staff/{{id}}/{what}", body, id=staff_id)
    event["requestContext"]["authorizer"]["staffId"] = as_staff
    return service.handler(event, None)


ADMIN_BODY = {
    "givenName": "Paul",
    "familyName": "Etoga",
    "phoneE164": "+237600000002",
    "email": "paul@example.com",
    "roles": ["TENANT_ADMIN"],
}
DOCTOR_BODY = {
    **BODY,
    "phoneE164": "+237600000009",
    "roles": ["CLINICIAN"],
    "specialty": "Cardiology",
    "registrationYear": 2010,
    "ordreNumber": "4821",
    "languages": ["fr"],
}


class TestReinstating:
    """FR-ADM-02: an account is suspended, and can be taken back."""

    def test_an_account_comes_back_as_it_was(self, wired):
        staff_id = make()
        People(wired).activate(tenant_id=TENANT, staff_id=staff_id)
        act(staff_id, "suspend")
        back = act(staff_id, "reinstate")
        assert (back["statusCode"], body_of(back)["status"]) == (200, "ACTIVE")

    def test_one_that_never_signed_in_still_must(self, wired):
        staff_id = make()
        act(staff_id, "suspend")
        assert body_of(act(staff_id, "reinstate"))["status"] == "INVITED"

    def test_only_a_suspended_account_is_reinstated(self, wired):
        assert act(make(), "reinstate")["statusCode"] == 409

    def test_an_account_is_suspended_once(self, wired):
        staff_id = make()
        act(staff_id, "suspend")
        assert act(staff_id, "suspend")["statusCode"] == 409

    def test_a_clinician_returns_to_the_directory(self, wired):
        staff_id = make(DOCTOR_BODY)
        people = People(wired)
        act(staff_id, "suspend")
        assert people.clinicians(TENANT) == []
        act(staff_id, "reinstate")
        assert [c["clinicianProfileId"] for c in people.clinicians(TENANT)] == [staff_id]


class TestSomebodyIsLeftToRunTheHospital:
    def test_nobody_suspends_or_changes_their_own_account(self, wired):
        mine = make(ADMIN_BODY)
        for what, body in (
            ("suspend", None),
            ("authenticator", None),
            ("roles", {"roles": ["RECEPTIONIST"]}),
        ):
            refused = act(mine, what, as_staff=mine, body=body)
            assert (refused["statusCode"], body_of(refused)["detail"]["rule"]) == (
                409,
                "OWN_ACCOUNT",
            )

    def test_two_administrators_cannot_remove_each_other(self, wired):
        people = People(wired)
        first = make(ADMIN_BODY)
        second = make(ADMIN_BODY, phoneE164="+237600000003", email="rose@example.com")
        for staff_id in (first, second):
            people.activate(tenant_id=TENANT, staff_id=staff_id)
        assert act(second, "suspend", as_staff=first)["statusCode"] == 200
        # The second still holds a token for up to an hour, and it opens nothing.
        assert act(first, "suspend", as_staff=second)["statusCode"] == 403

    def test_a_new_password_for_each_does_not_open_a_way_round(self, wired):
        people = People(wired)
        first = make(ADMIN_BODY)
        second = make(ADMIN_BODY, phoneE164="+237600000003", email="rose@example.com")
        for staff_id in (first, second):
            people.activate(tenant_id=TENANT, staff_id=staff_id)
        assert act(second, "temporary-password", as_staff=first)["statusCode"] == 200
        assert act(first, "temporary-password", as_staff=second)["statusCode"] == 200
        refused = act(first, "suspend", as_staff=second)
        assert body_of(refused)["detail"]["rule"] == "LAST_ADMINISTRATOR"

    def test_an_administrator_made_a_receptionist_administers_nothing(self, wired):
        people = People(wired)
        first = make(ADMIN_BODY)
        second = make(
            ADMIN_BODY, phoneE164="+237600000003", email="rose@example.com", clinicId=CLINIC
        )
        for staff_id in (first, second):
            people.activate(tenant_id=TENANT, staff_id=staff_id)
        changed = act(second, "roles", as_staff=first, body={"roles": ["RECEPTIONIST"]})
        assert (changed["statusCode"], body_of(changed)["sessionsEnded"]) == (200, True)
        # The old token still says administrator. The record does not.
        assert act(first, "temporary-password", as_staff=second)["statusCode"] == 403

    def test_the_last_working_administrator_stays(self, wired):
        people = People(wired)
        only = make(ADMIN_BODY)
        people.activate(tenant_id=TENANT, staff_id=only)
        # Invited, so never signed in: not somebody who can run the hospital yet.
        make(ADMIN_BODY, phoneE164="+237600000003", email="rose@example.com")
        refused = act(only, "suspend")
        assert (refused["statusCode"], body_of(refused)["detail"]["rule"]) == (
            409,
            "LAST_ADMINISTRATOR",
        )


class TestARoleAnAccountCanCarry:
    def test_a_receptionist_without_a_registration_is_not_made_a_clinician(self, wired):
        refused = act(make(), "roles", body={"roles": ["CLINICIAN"]})
        assert refused["statusCode"] == 400
        assert "specialty" in body_of(refused)["detail"]["missing"]

    def test_an_administrator_needs_an_email(self, wired):
        refused = act(make(), "roles", body={"roles": ["TENANT_ADMIN"]})
        assert body_of(refused)["detail"]["missing"] == ["email"]

    def test_a_unit_that_does_not_exist_is_refused(self, wired):
        made = service.handler(
            admin_event("POST", "/admin/staff", {**BODY, "clinicId": "c-nowhere"}), None
        )
        assert made["statusCode"] == 404

    def test_a_clinician_given_another_role_leaves_the_directory(self, wired):
        staff_id = make(DOCTOR_BODY)
        assert act(staff_id, "roles", body={"roles": ["CLINIC_MANAGER"]})["statusCode"] == 200
        assert People(wired).clinicians(TENANT) == []


class TestVisitsAhead:
    def visit(self, repository, staff_id: str, days: int, state: str = "BOOKED") -> None:
        at = dt.datetime.now(tz=dt.UTC) + dt.timedelta(days=days)
        repository.put(
            keys.appointment(TENANT, f"a-{days}"),
            {
                "type": "APPOINTMENT",
                "appointmentId": f"a-{days}",
                "tenantId": TENANT,
                "clinicianProfileId": staff_id,
                "clinicId": CLINIC,
                "startAt": at.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "state": state,
            },
        )

    def test_the_administrator_is_told_who_is_left_waiting(self, wired):
        staff_id = make(DOCTOR_BODY)
        self.visit(wired, staff_id, -2)
        self.visit(wired, staff_id, 3)
        self.visit(wired, staff_id, 9, "CONFIRMED")
        self.visit(wired, staff_id, 12, "CANCELLED")
        ahead = body_of(act(staff_id, "visits"))
        assert ahead["count"] == 2
        assert ahead["firstStartAt"] < ahead["lastStartAt"]
        assert body_of(act(staff_id, "suspend"))["visitsAhead"] == 2


class TestTheAuthenticator:
    """FR-ACC-11: a way back from a lost phone."""

    def test_the_next_sign_in_sets_up_a_new_one(self, wired, monkeypatch):
        asked: dict[str, object] = {}
        client = service.cognito()

        class Pool:
            def __getattr__(self, name: str) -> object:
                if name == "admin_set_user_mfa_preference":
                    return lambda **kw: asked.update(kw)
                return getattr(client, name)

        monkeypatch.setattr(service, "cognito", Pool)
        done = act(make(ADMIN_BODY), "authenticator")
        assert (done["statusCode"], body_of(done)["sessionsEnded"]) == (200, True)
        assert asked["SoftwareTokenMfaSettings"] == {"Enabled": False, "PreferredMfa": False}

    def test_a_suspended_account_comes_back_first(self, wired):
        staff_id = make()
        act(staff_id, "suspend")
        assert act(staff_id, "authenticator")["statusCode"] == 409


class TestAChangedMobile:
    def test_a_new_password_finds_the_sign_in_by_its_fixed_identifier(self, wired):
        staff_id = make()
        people = People(wired)
        person_id = people.staff(TENANT, staff_id)["personId"]
        person = people.person_record(person_id)
        wired.put(keys.person(person_id), {**person, "phoneE164": "+237600000077"})
        assert act(staff_id, "temporary-password")["statusCode"] == 200


class TestTemporaryPassword:
    """A fresh temporary password, for an expired first one or a forgotten one."""

    def reset(self, staff_id: str, role: str = "TENANT_ADMIN"):
        event = admin_event("POST", "/admin/staff/{id}/temporary-password", id=staff_id)
        event["requestContext"]["authorizer"]["roles"] = role
        return service.handler(event, None)

    def test_an_administrator_gets_a_new_password_once(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        result = self.reset(str(created["staffId"]))
        assert result["statusCode"] == 200
        issued = body_of(result)
        assert issued["temporaryPassword"] != created["temporaryPassword"]
        assert len(str(issued["temporaryPassword"])) >= 12
        assert issued["signInName"] == BODY["phoneE164"]

    def test_the_pool_must_have_the_password_changed_at_sign_in(self, wired, pool):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        self.reset(str(created["staffId"]))
        client = boto3.client("cognito-idp", region_name="us-east-1")
        user = client.admin_get_user(UserPoolId=pool, Username=str(created["signInName"]))
        assert user["UserStatus"] == "FORCE_CHANGE_PASSWORD"

    def test_an_active_account_is_awaiting_its_own_password_again(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        People(wired).activate(tenant_id=TENANT, staff_id=str(created["staffId"]))
        assert body_of(self.reset(str(created["staffId"])))["status"] == "INVITED"

    def test_a_suspended_account_is_restored_first(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        service.handler(
            admin_event("POST", "/admin/staff/{id}/suspend", id=str(created["staffId"])), None
        )
        assert self.reset(str(created["staffId"]))["statusCode"] == 409

    def test_a_clinic_manager_cannot_issue_one(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        assert self.reset(str(created["staffId"]), role="CLINIC_MANAGER")["statusCode"] == 403


class TestCorrectingAClinician:
    """A clinician's specialty, registration and languages, corrected after creation."""

    CLINICIAN = {
        **BODY,
        "roles": ["CLINICIAN"],
        "clinicId": "c-douala-01",
        "specialty": "General Practioner",
        "registrationYear": 2015,
        "ordreNumber": "CM-ONMC-7",
        "languages": ["en"],
    }

    def clinician(self) -> str:
        result = service.handler(admin_event("POST", "/admin/staff", self.CLINICIAN), None)
        assert result["statusCode"] == 201, result["body"]
        return str(body_of(result)["staffId"])

    def correct(self, staff_id: str, body: object, role: str = "TENANT_ADMIN"):
        event = admin_event("PATCH", "/admin/staff/{id}/clinician", body, id=staff_id)
        event["requestContext"]["authorizer"]["roles"] = role  # type: ignore[index]
        return service.handler(event, None)

    def test_a_typo_in_the_specialty_is_corrected(self, wired):
        staff_id = self.clinician()
        result = self.correct(staff_id, {"specialty": "General Practitioner"})
        assert result["statusCode"] == 200, result["body"]
        profile = wired.get(keys.clinician_profile(TENANT, staff_id))
        assert profile["specialty"] == "General Practitioner"
        assert profile["ordreNumber"] == "CM-ONMC-7"

    def test_the_form_reads_what_is_there(self, wired):
        staff_id = self.clinician()
        read = admin_event("GET", "/admin/staff/{id}/clinician", id=staff_id)
        shown = body_of(service.handler(read, None))
        assert (shown["specialty"], shown["registrationYear"]) == ("General Practioner", 2015)

    def test_a_new_registration_year_moves_the_seniority_band(self, wired):
        staff_id = self.clinician()
        before = wired.get(keys.clinician_profile(TENANT, staff_id))
        self.correct(staff_id, {"registrationYear": 1995})
        after = wired.get(keys.clinician_profile(TENANT, staff_id))
        assert after["seniorityBand"] != before["seniorityBand"]
        assert after["directorySort"] != before["directorySort"]

    def test_the_name_and_unit_are_not_changed_here(self, wired):
        staff_id = self.clinician()
        assert self.correct(staff_id, {"givenName": "Someone"})["statusCode"] == 400
        assert self.correct(staff_id, {"specialty": "  "})["statusCode"] == 400

    def test_an_account_that_is_not_a_clinician_has_nothing_to_correct(self, wired):
        created = body_of(service.handler(admin_event("POST", "/admin/staff", BODY), None))
        assert self.correct(str(created["staffId"]), {"specialty": "X"})["statusCode"] == 404

    def test_a_clinic_manager_cannot_correct_one(self, wired):
        staff_id = self.clinician()
        refused = self.correct(staff_id, {"specialty": "X"}, role="CLINIC_MANAGER")
        assert refused["statusCode"] == 403


class TestListingAccounts:
    """The administration console's list of staff accounts (FR-ACC-04, FR-ACC-18)."""

    def create(self, **overrides):
        result = service.handler(admin_event("POST", "/admin/staff", {**BODY, **overrides}), None)
        assert result["statusCode"] == 201, result["body"]
        return body_of(result)

    def listing(self, query: dict[str, str] | None = None, **authorizer):
        event = admin_event("GET", "/admin/staff")
        event["queryStringParameters"] = query
        event["requestContext"]["authorizer"].update(authorizer)  # type: ignore[index]
        return service.handler(event, None)

    def many(self, count: int) -> None:
        for i in range(count):
            self.create(
                givenName=f"Person{i:02d}",
                familyName=f"Family{i:02d}",
                phoneE164=f"+120255501{i:02d}",
            )

    def test_an_administrator_sees_every_account_by_family_name(self, wired):
        self.create(givenName="Brice", familyName="Tagne", phoneE164="+12025550171")
        self.create(givenName="Amina", familyName="Ngo", phoneE164="+12025550172")
        found = body_of(self.listing())
        assert found["count"] == 2
        assert [a["familyName"] for a in found["accounts"]] == ["Ngo", "Tagne"]

    def test_a_new_account_must_still_set_its_password(self, wired):
        self.create()
        account = body_of(self.listing())["accounts"][0]
        assert account["mustSetPassword"] is True
        assert account["signInName"] == BODY["phoneE164"]

    def test_nothing_secret_is_listed(self, wired):
        self.create()
        assert "temporaryPassword" not in body_of(self.listing())["accounts"][0]

    def test_a_suspended_account_stays_on_the_list(self, wired):
        created = self.create()
        service.handler(
            admin_event("POST", "/admin/staff/{id}/suspend", id=str(created["staffId"])), None
        )
        account = body_of(self.listing())["accounts"][0]
        assert account["status"] == "SUSPENDED"

    def test_another_tenants_accounts_are_not_listed(self, wired):
        self.create()
        assert body_of(self.listing(tenantId="t-other"))["count"] == 0

    @pytest.mark.parametrize("role", ["RECEPTIONIST", "CLINICIAN", "CLINIC_MANAGER"])
    def test_only_an_administrator_may_list(self, wired, role):
        assert self.listing(roles=role, clinicId=CLINIC)["statusCode"] == 403

    def test_the_list_comes_a_page_at_a_time(self, wired):
        """NFR-PERF-04: no response lists more than 50."""
        self.many(5)
        first = body_of(self.listing({"limit": "2"}))
        assert first["count"] == 5
        assert [a["familyName"] for a in first["accounts"]] == ["Family00", "Family01"]
        second = body_of(self.listing({"limit": "2", "cursor": str(first["nextCursor"])}))
        assert [a["familyName"] for a in second["accounts"]] == ["Family02", "Family03"]
        last = body_of(self.listing({"limit": "2", "cursor": str(second["nextCursor"])}))
        assert [a["familyName"] for a in last["accounts"]] == ["Family04"]
        assert last["nextCursor"] is None

    def test_a_page_is_never_longer_than_fifty(self):
        assert paging.page_size("500") == paging.PAGE_LIMIT == 50
        assert paging.page_size(None, default=service.DEFAULT_PAGE) == 25

    def test_a_search_finds_by_name_or_number(self, wired):
        self.create(givenName="Brice", familyName="Tagne", phoneE164="+12025550171")
        self.create(givenName="Amina", familyName="Ngo", phoneE164="+12025550172")
        assert [a["familyName"] for a in body_of(self.listing({"q": "brice t"}))["accounts"]] == [
            "Tagne"
        ]
        assert [a["familyName"] for a in body_of(self.listing({"q": "0172"}))["accounts"]] == [
            "Ngo"
        ]
        assert body_of(self.listing({"q": "front desk"}))["count"] == 2

    def test_filters_narrow_by_role_clinic_and_status(self, wired):
        wired.put(
            keys.clinic(TENANT, "c-other"),
            {"type": "CLINIC", "tenantId": TENANT, "clinicId": "c-other", "name": "Eye Unit"},
        )
        self.create(phoneE164="+12025550171")
        manager = self.create(
            givenName="Rodrigue",
            familyName="Owona",
            phoneE164="+12025550172",
            roles=["CLINIC_MANAGER"],
            clinicId="c-other",
        )
        service.handler(
            admin_event("POST", "/admin/staff/{id}/suspend", id=str(manager["staffId"])), None
        )
        by_role = body_of(self.listing({"role": "CLINIC_MANAGER"}))
        assert [a["familyName"] for a in by_role["accounts"]] == ["Owona"]
        by_clinic = body_of(self.listing({"clinic": CLINIC}))
        assert [a["familyName"] for a in by_clinic["accounts"]] == ["Ngo"]
        suspended = body_of(self.listing({"status": "suspended"}))
        assert [a["familyName"] for a in suspended["accounts"]] == ["Owona"]
        awaiting = body_of(self.listing({"status": "awaiting"}))
        assert [a["familyName"] for a in awaiting["accounts"]] == ["Ngo"]

    def test_facets_count_every_account_whatever_the_filter(self, wired):
        self.create(phoneE164="+12025550171")
        self.create(givenName="Esther", familyName="Mbarga", phoneE164="+12025550172")
        facets = body_of(self.listing({"q": "esther"}))["facets"]
        assert facets["roles"] == {"RECEPTIONIST": 2}
        assert facets["clinics"] == {CLINIC: 2}
        assert facets["status"] == {"awaiting": 2}

    def test_an_account_that_has_signed_in_is_no_longer_awaiting(self, wired):
        created = self.create()
        People(wired).activate(tenant_id=TENANT, staff_id=str(created["staffId"]))
        account = body_of(self.listing())["accounts"][0]
        assert account["mustSetPassword"] is False

    @pytest.mark.parametrize(
        "query", [{"cursor": "not-a-cursor"}, {"status": "sleeping"}, {"limit": "ten"}]
    )
    def test_a_query_the_list_cannot_answer_is_refused(self, wired, query):
        assert self.listing(query)["statusCode"] == 400
