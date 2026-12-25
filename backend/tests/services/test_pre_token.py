"""The trigger puts the caller into the access token, and nothing else.

Cognito leaves custom attributes out of the access token, and the API
authorises on the access token, so without this trigger the authoriser has a
valid token it cannot resolve a caller from.

Verifies FR-ACC-03 and FR-ACC-18: an account carries the roles its hospital
gave it, and nothing a person writes on their own account can change them. Also
ADR 0017: the person record is the only source.
"""

from __future__ import annotations

from unittest.mock import Mock

import pytest

from atria.data.people import ResolvedPerson
from atria.services.identity import pre_token


def event(**attributes: str) -> dict[str, object]:
    return {
        "triggerSource": "TokenGeneration_Authentication",
        "userPoolId": "us-east-1_test",
        "request": {"userAttributes": attributes},
    }


# What a stranger could write on an account they registered themselves.
CLAIMED = {
    "custom:tenantId": "t-cm-001",
    "custom:personId": "p-1",
    "custom:roles": "TENANT_ADMIN",
}
DESK = ResolvedPerson(
    person_id="p-1", tenant_id="t-cm-001", roles=("RECEPTIONIST",), staff_id="s-1"
)


class TestClaimsFromPerson:
    def test_an_unknown_role_is_dropped(self):
        """A typo in a record must not become a permission."""
        resolved = ResolvedPerson(
            person_id="p-1", tenant_id="t-cm-001", roles=("RECEPTIONIST", "SUPERUSER")
        )
        assert pre_token.claims_from_person(resolved)["roles"] == "RECEPTIONIST"

    def test_a_staff_person_yields_the_full_set(self):
        resolved = ResolvedPerson(
            person_id="p-1",
            tenant_id="t-cm-001",
            roles=("RECEPTIONIST",),
            staff_id="s-1",
            clinic_id="c-douala-01",
            phone_verified=True,
            languages=("fr",),
        )
        claims = pre_token.claims_from_person(resolved)
        assert claims == {
            "personId": "p-1",
            "tenantId": "t-cm-001",
            "roles": "RECEPTIONIST",
            "staffId": "s-1",
            "clinicId": "c-douala-01",
            "phoneVerified": "true",
            "languages": "fr",
        }

    def test_a_patient_only_person_carries_no_staff_claims(self):
        resolved = ResolvedPerson(
            person_id="p-2",
            tenant_id="t-cm-001",
            roles=("PATIENT",),
            patient_profile_id="pp-1",
        )
        claims = pre_token.claims_from_person(resolved)
        assert claims == {
            "personId": "p-2",
            "tenantId": "t-cm-001",
            "roles": "PATIENT",
            "patientProfileId": "pp-1",
        }

    def test_a_suspended_membership_yields_no_roles_claim(self):
        resolved = ResolvedPerson(person_id="p-3", tenant_id=None, roles=())
        claims = pre_token.claims_from_person(resolved)
        assert claims == {"personId": "p-3"}


class TestResolveClaims:
    @pytest.fixture
    def people(self, monkeypatch):
        fake = Mock()
        monkeypatch.setattr(pre_token, "people", lambda: fake)
        return fake

    def test_the_record_wins_over_what_the_account_says(self, people):
        people.resolve.return_value = DESK
        claims = pre_token.resolve_claims(event(sub="sub-1", **CLAIMED))
        assert (claims["roles"], claims["staffId"]) == ("RECEPTIONIST", "s-1")
        people.resolve.assert_called_once_with("sub-1")

    def test_an_account_with_no_record_cannot_name_its_own_role(self, people):
        """Anyone may register: a role they typed in themselves is not a role."""
        people.resolve.return_value = None
        assert pre_token.resolve_claims(event(sub="sub-2", **CLAIMED)) == {}

    def test_no_subject_gives_nothing(self, people):
        assert pre_token.resolve_claims(event(**CLAIMED)) == {}
        people.resolve.assert_not_called()

    def test_a_record_that_cannot_be_read_stops_the_sign_in(self, people):
        people.resolve.side_effect = RuntimeError("table unavailable")
        with pytest.raises(RuntimeError):
            pre_token.resolve_claims(event(sub="sub-3", **CLAIMED))


class TestHandler:
    def test_the_claims_go_on_both_tokens(self, monkeypatch):
        fake = Mock()
        fake.resolve.return_value = DESK
        monkeypatch.setattr(pre_token, "people", lambda: fake)

        result = pre_token.handler(event(sub="sub-1"), None)
        assert result["userPoolId"] == "us-east-1_test"
        override = result["response"]["claimsAndScopeOverrideDetails"]
        for section in ("accessTokenGeneration", "idTokenGeneration"):
            assert override[section]["claimsToAddOrOverride"]["roles"] == "RECEPTIONIST"
