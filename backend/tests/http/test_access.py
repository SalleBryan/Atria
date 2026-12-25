"""A staff token counts only as far as the staff record does (FR-ACC-18, ADR 0029)."""

from __future__ import annotations

import json

import pytest

from atria.data import keys
from atria.http import requests, responses
from atria.http.handler import api

TENANT = "t-1"


@api
def who(event, _context):
    caller = requests.principal_from(event)
    return responses.ok({"roles": list(caller.roles), "staffId": caller.staff_id})


def ask(roles: str, **context):
    caller = {"personId": "p-1", "tenantId": TENANT, "roles": roles, "staffId": "s-1", **context}
    result = who({"requestContext": {"authorizer": caller}}, None)
    return result["statusCode"], json.loads(result["body"])


@pytest.fixture
def record(repository):
    def write(roles, status="ACTIVE"):
        repository.put(keys.staff_membership(TENANT, "s-1"), {"roles": roles, "status": status})

    return write


def test_an_account_that_works_here_passes_unchanged(record):
    record(["RECEPTIONIST"])
    assert ask("RECEPTIONIST") == (200, {"roles": ["RECEPTIONIST"], "staffId": "s-1"})


@pytest.mark.parametrize("status", ["SUSPENDED", "DELETION_PENDING", "ENDED"])
def test_an_account_that_was_stopped_is_refused_whatever_its_token_says(record, status):
    record(["TENANT_ADMIN"], status)
    assert ask("TENANT_ADMIN")[0] == 403


def test_a_role_taken_away_stops_counting_at_once(record):
    record(["RECEPTIONIST"])
    assert ask("TENANT_ADMIN")[0] == 403
    assert ask("TENANT_ADMIN,RECEPTIONIST")[1]["roles"] == ["RECEPTIONIST"]


def test_a_role_only_the_record_holds_waits_for_the_next_sign_in(record):
    record(["RECEPTIONIST", "CLINIC_MANAGER"])
    assert ask("RECEPTIONIST")[1]["roles"] == ["RECEPTIONIST"]


def test_a_suspended_colleague_goes_on_as_a_patient(record):
    record(["CLINICIAN"], "SUSPENDED")
    assert ask("PATIENT,CLINICIAN", patientProfileId="pp-1") == (
        200,
        {"roles": ["PATIENT"], "staffId": None},
    )


def test_a_patient_needs_no_staff_record(repository):
    assert ask("PATIENT", staffId="", patientProfileId="pp-1")[0] == 200
