"""Staff sign-ins in the audit log, the failed ones too (ADR 0037, FR-PRV-06, NFR-CMP-03).

The events are shaped as CloudTrail really writes them, taken from the
development account with every identifier replaced.
"""

from __future__ import annotations

import datetime as dt
import json

import pytest

from atria.core import sign_ins as rules
from atria.core import staff as staff_rules
from atria.data import keys
from atria.data.audit import AuditLog
from atria.data.people import People
from atria.services.audit import log as audit_service
from atria.services.audit import sign_ins as service

TENANT = "t-1"
UNIT = "u-1"
STAFF_SUB, PATIENT_SUB = "sub-staff", "sub-patient"
STAFF_PAGE, PATIENT_PAGE = "client-staff", "client-patient"
AT = "2026-12-26T07:58:12Z"
DAY = dt.date(2026, 12, 26)

WRONG = ("NotAuthorizedException", "Incorrect username or password.")
MANY = ("NotAuthorizedException", "Password attempts exceeded")


def detail(
    *,
    name="RespondToAuthChallenge",
    step="PASSWORD_VERIFIER",
    error=None,
    answer=None,
    sub=STAFF_SUB,
    page=STAFF_PAGE,
    at=AT,
    number="e-1",
):
    out = {
        "eventTime": at,
        "eventSource": "cognito-idp.amazonaws.com",
        "eventName": name,
        "sourceIPAddress": "196.202.1.10",
        "userAgent": "Mozilla/5.0 test",
        "requestParameters": {
            "clientId": page,
            "challengeName": step,
            "challengeResponses": "HIDDEN_DUE_TO_SECURITY_REASONS",
        },
        "responseElements": answer,
        "requestID": "r-1",
        "eventID": number,
    }
    if name == "InitiateAuth":
        out["requestParameters"] = {
            "clientId": page,
            "authFlow": step,
            "authParameters": "HIDDEN_DUE_TO_SECURITY_REASONS",
        }
    if error:
        out["errorCode"], out["errorMessage"] = error
    if sub:
        out["additionalEventData"] = {"sub": sub}
    return out


TOKENS = {"authenticationResult": {"accessToken": "HIDDEN_DUE_TO_SECURITY_REASONS"}}


class TestReadingAnEvent:
    @pytest.mark.parametrize(
        ("event", "action"),
        [
            (detail(answer=TOKENS), rules.OK),
            (detail(step="SOFTWARE_TOKEN_MFA", answer=TOKENS), rules.OK),
            (detail(step="NEW_PASSWORD_REQUIRED", answer=TOKENS), rules.OK),
            (detail(error=WRONG), rules.WRONG_PASSWORD),
            (detail(name="InitiateAuth", step="USER_SRP_AUTH", error=MANY), rules.LOCKED),
            (
                detail(
                    step="SOFTWARE_TOKEN_MFA",
                    error=("CodeMismatchException", "Invalid code received for user"),
                ),
                rules.WRONG_CODE,
            ),
            (
                detail(
                    error=(
                        "NotAuthorizedException",
                        "Temporary password has expired and must be reset by an administrator.",
                    )
                ),
                rules.EXPIRED,
            ),
            (detail(error=("NotAuthorizedException", "User is disabled.")), rules.SUSPENDED),
            (detail(error=("SomethingNewException", "words nobody has seen")), rules.REFUSED),
        ],
    )
    def test_each_ending_has_its_own_action(self, event, action):
        found = rules.attempt(event)
        assert found is not None
        assert (found.action, found.at) == (action, "2026-12-26T07:58:12.000Z")

    @pytest.mark.parametrize(
        "event",
        [
            # The password was right and the code is still to come.
            detail(answer={"challengeName": "SOFTWARE_TOKEN_MFA"}),
            # A session renewed itself, or could not.
            detail(name="InitiateAuth", step="REFRESH_TOKEN_AUTH", answer=TOKENS),
            detail(name="InitiateAuth", step="REFRESH_TOKEN_AUTH", error=WRONG),
            # A new password that breaks the rules.
            detail(step="NEW_PASSWORD_REQUIRED", error=("InvalidPasswordException", "too short")),
            detail(error=("TooManyRequestsException", "Rate exceeded")),
            detail(name="ForgotPassword"),
        ],
    )
    def test_a_step_on_the_way_is_not_an_attempt(self, event):
        assert rules.attempt(event) is None

    def test_every_action_has_words_in_the_export(self):
        for action in (rules.OK, rules.UNKNOWN, *(a for _, a in rules.REFUSALS)):
            assert action in audit_service.ACTION_LABEL


@pytest.fixture
def written(repository, monkeypatch):
    monkeypatch.setenv("DEFAULT_TENANT_ID", TENANT)
    monkeypatch.setenv("STAFF_CLIENT_IDS", f"{STAFF_PAGE},client-admin")
    log = AuditLog(repository, clock=lambda: dt.datetime(2026, 12, 26, 9, tzinfo=dt.UTC))
    service.use(log)
    people = People(repository)
    _person, membership = people.create_staff_account(
        tenant_id=TENANT,
        account=staff_rules.StaffAccount(
            given_name="Ama",
            family_name="Testeur",
            phone_e164="+237600000011",
            roles=("RECEPTIONIST",),
            clinic_id=UNIT,
        ),
        cognito_sub=STAFF_SUB,
    )
    repository.put(
        keys.person("p-patient"),
        {
            "type": "PERSON",
            "personId": "p-patient",
            "cognitoSub": PATIENT_SUB,
            "patientProfiles": [{"tenantId": TENANT, "patientProfileId": "pp-1"}],
        },
    )
    yield lambda: log.entries(TENANT, DAY, DAY)
    service.use(None)
    del membership


def send(event):
    return service.handler({"detail": event}, None)["outcome"]


class TestWritingAnEntry:
    def test_a_sign_in_says_who_when_and_from_where(self, written):
        assert send(detail(answer=TOKENS)) == rules.OK
        [entry] = written()
        assert (entry["kind"], entry["actorRole"], entry["clinicId"]) == (
            "SIGN_IN",
            "RECEPTIONIST",
            UNIT,
        )
        assert entry["subjectId"] == entry["actorStaffId"]
        assert entry["occurredAt"] == "2026-12-26T07:58:12.000Z"
        assert entry["source"]["ip"] == "196.202.1.10"
        assert "HIDDEN" not in json.dumps(entry, default=str)

    def test_the_same_event_twice_is_one_entry(self, written):
        send(detail(error=WRONG))
        assert send(detail(error=WRONG)) == "already written"
        assert len(written()) == 1

    def test_a_colleague_at_the_patients_page_is_still_a_colleague(self, written):
        assert send(detail(answer=TOKENS, page=PATIENT_PAGE)) == rules.OK
        assert len(written()) == 1

    def test_a_patient_is_never_written_down(self, written):
        assert send(detail(answer=TOKENS, sub=PATIENT_SUB, page=PATIENT_PAGE)) == "not staff"
        assert send(detail(error=WRONG, sub=None, page=PATIENT_PAGE)) == "not staff"
        assert written() == []

    def test_a_patient_at_the_staff_page_is_not_named(self, written):
        assert send(detail(answer=TOKENS, sub=PATIENT_SUB)) == rules.UNKNOWN
        [entry] = written()
        assert entry["actorPersonId"] == ""
        assert "p-patient" not in json.dumps(entry, default=str)

    def test_a_suspended_colleague_is_named(self, written, repository):
        person = People(repository).by_cognito_sub(STAFF_SUB)
        person["memberships"][0]["status"] = "SUSPENDED"
        repository.put(keys.person(person["personId"]), person)
        assert send(detail(error=("NotAuthorizedException", "User is disabled."))) == (
            rules.SUSPENDED
        )
        assert written()[0]["actorPersonId"] == person["personId"]

    def test_nobody_can_fill_the_log(self, written):
        """An attempt that costs its maker nothing is written once in ten minutes."""
        for minute in (0, 4, 9, 11):
            send(
                detail(
                    error=WRONG, sub=None, at=f"2026-12-26T08:{minute:02}:00Z", number=f"u{minute}"
                )
            )
            send(
                detail(
                    name="InitiateAuth",
                    step="USER_SRP_AUTH",
                    error=MANY,
                    at=f"2026-12-26T08:{minute:02}:00Z",
                    number=f"l{minute}",
                )
            )
        actions = [e["action"] for e in written()]
        assert sorted(actions) == [rules.LOCKED] * 2 + [rules.UNKNOWN] * 2

    def test_being_stopped_is_flagged_for_review(self, written):
        send(detail(name="InitiateAuth", step="USER_SRP_AUTH", error=MANY))
        assert written()[0]["flags"] == [rules.TOO_MANY_TRIES]


class TestReadingThemBack:
    def ask(self, resource, role="TENANT_ADMIN", **query):
        return audit_service.handler(
            {
                "httpMethod": "GET",
                "resource": resource,
                "queryStringParameters": {"from": "2026-12-26", "to": "2026-12-26", **query},
                "headers": {},
                "requestContext": {
                    "authorizer": {
                        "personId": "p-boss",
                        "tenantId": TENANT,
                        "roles": role,
                        "staffId": "s-boss",
                        "clinicId": UNIT if role == "CLINIC_MANAGER" else "",
                        "secondFactor": "true",
                    }
                },
            },
            None,
        )

    def test_the_kind_filter_finds_them_and_the_file_says_them_in_words(self, written):
        send(detail(answer=TOKENS))
        send(detail(error=WRONG, sub=None, number="e-2"))
        listed = json.loads(self.ask("/audit", kind="SIGN_IN")["body"])
        assert {e["action"] for e in listed["entries"]} == {rules.OK, rules.UNKNOWN}
        assert [a["name"] for a in listed["actors"]] == ["Ama Testeur"]
        assert json.loads(self.ask("/audit", kind="WRITE")["body"])["entries"] == []
        file = json.loads(self.ask("/audit/export")["body"])
        rows = [dict(zip(file["columns"], row, strict=True)) for row in file["rows"]]
        assert {r["Action"] for r in rows if r["Kind"] == "Sign-in"} == {
            "Signed in",
            "Tried without a staff account",
        }

    def test_a_unit_manager_reads_their_own_units(self, written):
        send(detail(answer=TOKENS))
        send(detail(error=WRONG, sub=None, number="e-2"))
        listed = json.loads(self.ask("/audit", role="CLINIC_MANAGER")["body"])
        assert [e["action"] for e in listed["entries"]] == [rules.OK]
