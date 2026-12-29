"""NFR-SEC-05: one person cannot use up the API."""

from __future__ import annotations

import json

import boto3
import pytest
from botocore.exceptions import ClientError
from moto import mock_aws

from atria.http import pace
from atria.http.handler import api

NOON = 1_800_000_000 - 1_800_000_000 % 60


def asked(method: str = "GET", person: str | None = "p-1", tenant: str = "t-1") -> dict:
    caller = {"personId": person, "tenantId": tenant, "roles": "PATIENT"} if person else {}
    return {
        "httpMethod": method,
        "resource": "/clinics",
        "requestContext": {"authorizer": caller},
    }


@pytest.fixture
def counts(aws_credentials, monkeypatch):
    monkeypatch.setenv(pace.CALLS_ENV, "3")
    monkeypatch.setenv(pace.WRITES_ENV, "1")
    with mock_aws():
        table = boto3.resource("dynamodb", region_name="us-east-1").create_table(
            TableName="calls",
            KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}],
            AttributeDefinitions=[{"AttributeName": "pk", "AttributeType": "S"}],
            BillingMode="PAY_PER_REQUEST",
        )
        pace.use(table)
        yield table
        pace.use(None)


def test_the_fourth_request_in_a_minute_waits_for_the_next(counts):
    for _ in range(3):
        pace.keep(asked(), now=NOON + 20)
    with pytest.raises(pace.TooManyRequests) as refused:
        pace.keep(asked(), now=NOON + 20)
    assert refused.value.detail == {"retryAfterSeconds": 40}
    pace.keep(asked(), now=NOON + 60)


def test_changes_have_a_smaller_share_and_reading_goes_on(counts):
    pace.keep(asked("POST"), now=NOON)
    with pytest.raises(pace.TooManyRequests):
        pace.keep(asked("DELETE"), now=NOON)
    pace.keep(asked("GET"), now=NOON)


def test_nobody_uses_up_a_colleagues_share(counts):
    for _ in range(3):
        pace.keep(asked(person="p-1"), now=NOON)
    pace.keep(asked(person="p-2"), now=NOON)
    pace.keep(asked(person="p-1", tenant="t-2"), now=NOON)


def test_a_count_removes_itself(counts):
    pace.keep(asked(), now=NOON)
    held = counts.scan()["Items"][0]
    assert int(held["expiresAt"]) == NOON + pace.KEPT_SECONDS


def test_a_request_from_nobody_is_not_counted(counts):
    pace.keep(asked(person=None), now=NOON)
    assert counts.scan()["Items"] == []


def test_a_broken_count_never_stops_the_work():
    class Broken:
        def update_item(self, **_kwargs):
            raise ClientError({"Error": {"Code": "ThrottlingException"}}, "UpdateItem")

    pace.use(Broken())
    try:
        pace.keep(asked("POST"))
    finally:
        pace.use(None)


def test_the_caller_reads_how_long_to_wait(counts, audit_log):
    served = api(lambda _event, _context: {"statusCode": 200, "headers": {}, "body": ""})
    answers = [served(asked(), None) for _ in range(4)]
    # A minute may turn between two calls, never between all of them.
    if answers[-1]["statusCode"] == 200:
        answers = [served(asked(), None) for _ in range(4)]
    last = answers[-1]
    assert last["statusCode"] == 429
    assert 1 <= int(last["headers"]["Retry-After"]) <= 60
    assert json.loads(last["body"])["code"] == "too_many_requests"
