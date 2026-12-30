"""Shared fixtures.

The table fixture builds the real table from the specification's key and index
design, so a test that passes here is exercising the same shape the CDK
deploys. It runs against moto, not AWS.
"""

from __future__ import annotations

import functools
import os
import sys
from pathlib import Path

import boto3
import botocore.loaders
import botocore.session
import pytest
from moto import mock_aws

from atria.data.audit import AuditLog
from atria.data.repository import Repository
from atria.http import audit

TABLE_NAME = "atria-test-main"

# The indexes the services query. The deployed table carries five; a test only
# needs the ones it reads, and PersonIndex is the one the sign-in path uses.
INDEXES = [
    {
        "IndexName": "PersonIndex",
        "KeySchema": [{"AttributeName": "cognitoSub", "KeyType": "HASH"}],
        "Projection": {"ProjectionType": "ALL"},
    },
    {
        "IndexName": "PatientIndex",
        "KeySchema": [
            {"AttributeName": "patientProfileId", "KeyType": "HASH"},
            {"AttributeName": "startAt", "KeyType": "RANGE"},
        ],
        "Projection": {"ProjectionType": "ALL"},
    },
    {
        "IndexName": "ClinicianIndex",
        "KeySchema": [
            {"AttributeName": "clinicianProfileId", "KeyType": "HASH"},
            {"AttributeName": "startAt", "KeyType": "RANGE"},
        ],
        "Projection": {"ProjectionType": "ALL"},
    },
    {
        "IndexName": "ClinicDayIndex",
        "KeySchema": [
            {"AttributeName": "clinicDay", "KeyType": "HASH"},
            {"AttributeName": "startAt", "KeyType": "RANGE"},
        ],
        "Projection": {"ProjectionType": "ALL"},
    },
    {
        # Sparse: only a bookable clinician profile carries these, which is how
        # a suspended account leaves the directory.
        "IndexName": "DirectoryIndex",
        "KeySchema": [
            {"AttributeName": "directoryKey", "KeyType": "HASH"},
            {"AttributeName": "directorySort", "KeyType": "RANGE"},
        ],
        "Projection": {"ProjectionType": "ALL"},
    },
    {
        "IndexName": "MessageDayIndex",
        "KeySchema": [
            {"AttributeName": "messageDay", "KeyType": "HASH"},
            {"AttributeName": "messageSort", "KeyType": "RANGE"},
        ],
        "Projection": {"ProjectionType": "ALL"},
    },
]

ATTRIBUTES = [
    {"AttributeName": "pk", "AttributeType": "S"},
    {"AttributeName": "sk", "AttributeType": "S"},
    {"AttributeName": "cognitoSub", "AttributeType": "S"},
    {"AttributeName": "patientProfileId", "AttributeType": "S"},
    {"AttributeName": "startAt", "AttributeType": "S"},
    {"AttributeName": "clinicianProfileId", "AttributeType": "S"},
    {"AttributeName": "clinicDay", "AttributeType": "S"},
    {"AttributeName": "directoryKey", "AttributeType": "S"},
    {"AttributeName": "directorySort", "AttributeType": "S"},
    {"AttributeName": "messageDay", "AttributeType": "S"},
    {"AttributeName": "messageSort", "AttributeType": "S"},
]


# NFR-MNT-05: the routes a service's own handler answered well during this run.
# tests/test_every_route.py reads them, so it runs last.
ANSWERED: set[tuple[str, str]] = set()
LAST = "test_every_route.py"
_left_out: list[pytest.Item] = []


def _recorded(handler):
    @functools.wraps(handler)
    def wrapper(event, context):
        result = handler(event, context)
        # A trigger or the authoriser answers with something else, and no status.
        if "resource" in event and 200 <= (result or {}).get("statusCode", 0) < 300:
            ANSWERED.add((event["httpMethod"], event["resource"]))
        return result

    return wrapper


def pytest_deselected(items):
    _left_out.extend(items)


@pytest.hookimpl(trylast=True)
def pytest_collection_modifyitems(items):
    items.sort(key=lambda item: item.path.name == LAST)
    # Every service the tests use is imported by now, and they call it as
    # module.handler, so this sees each request whichever wrapper serves it.
    for name, module in list(sys.modules.items()):
        if name.startswith("atria.services.") and callable(getattr(module, "handler", None)):
            module.handler = _recorded(module.handler)


@pytest.fixture
def answered(request):
    """The routes answered in this run, or a skip when only part of the suite was asked for."""
    collected = {item.path for item in request.session.items}
    if _left_out or set(Path(__file__).parent.rglob("test_*.py")) - collected:
        pytest.skip("only the whole suite can say which routes have no test")
    return ANSWERED


@pytest.fixture(autouse=True, scope="session")
def shared_service_models():
    """Read the AWS service descriptions from disk once, not once per test.

    moto gives each test a new session, and each session would search the disk
    for them again: half the time of the whole suite. One session already shares
    one loader between all its clients, so sharing it changes no test.
    """
    loader = botocore.loaders.create_loader()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(botocore.session, "create_loader", lambda *_args: loader)
        yield


@pytest.fixture
def aws_credentials(monkeypatch):
    """Make sure no test can reach a real account."""
    for name, value in {
        "AWS_ACCESS_KEY_ID": "testing",
        "AWS_SECRET_ACCESS_KEY": "testing",
        "AWS_SECURITY_TOKEN": "testing",
        "AWS_SESSION_TOKEN": "testing",
        "AWS_DEFAULT_REGION": "us-east-1",
    }.items():
        monkeypatch.setenv(name, value)


@pytest.fixture
def table(aws_credentials):
    with mock_aws():
        dynamodb = boto3.resource("dynamodb", region_name="us-east-1")
        created = dynamodb.create_table(
            TableName=TABLE_NAME,
            KeySchema=[
                {"AttributeName": "pk", "KeyType": "HASH"},
                {"AttributeName": "sk", "KeyType": "RANGE"},
            ],
            AttributeDefinitions=ATTRIBUTES,
            GlobalSecondaryIndexes=INDEXES,
            BillingMode="PAY_PER_REQUEST",
        )
        yield created


@pytest.fixture
def repository(table):
    return Repository(table=table)


@pytest.fixture(autouse=True)
def audit_log(request):
    """Every staff request writes an audit entry; in a test, to the test table.

    A test with no table gets a log that keeps entries in memory, so a service
    test built on stubs still records, and can assert on what it recorded.
    """
    if "table" in request.fixturenames:
        log = AuditLog(Repository(table=request.getfixturevalue("table")))
    else:
        log = MemoryAuditLog()
    audit.use(log)
    yield log
    audit.use(None)


class _MemoryItems:
    """Just enough of a repository for the log's viewing marks."""

    def __init__(self) -> None:
        self.items: dict[tuple[str, str], dict] = {}

    def get(self, key, *, consistent=False):
        return self.items.get((key.pk, key.sk))

    def put(self, key, item):
        self.items[(key.pk, key.sk)] = item
        return item


class MemoryAuditLog(AuditLog):
    def __init__(self) -> None:
        super().__init__(repository=_MemoryItems())  # type: ignore[arg-type]
        self.written: list[dict] = []

    def record(self, item):
        self.written.append(item)
        return item


@pytest.fixture
def _main_table_env(monkeypatch):
    monkeypatch.setenv("MAIN_TABLE", TABLE_NAME)
    yield
    os.environ.pop("MAIN_TABLE", None)
