"""The whole API on this computer, for the journey tests and for a phone on a cable.

The real services and the real authoriser run in this one process, over
stand-ins for DynamoDB and Cognito that live in its memory (moto). Nothing here
can reach AWS, every person is invented, and all of it is gone when it stops.

    python tools/local_api.py                 on http://127.0.0.1:8800
    python tools/local_api.py --port 8801

The hospital is the demonstration one (atria_spec.hospital). Its queue is open at
every hour of every day with a session running now, and its specialists work
every morning, so a journey works whenever it is run.

A few addresses exist only here, because Cognito's own sign-in is not part of it:

    GET  /local/ready                         who works here, once it is open
    POST /local/sign-in  {"as": "patient"}    a new patient, signed in
    POST /local/sign-in  {"as": "k.ngassa"}   one of the staff, by sign-in name
"""

from __future__ import annotations

import argparse
import copy
import datetime as dt
import importlib
import itertools
import json
import os
import re
import sys
import threading
import time
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
for source in (ROOT / "backend" / "src", ROOT / "spec", ROOT / "tools"):
    sys.path.insert(0, str(source))

# Before anything can make a client: no key here opens anything.
os.environ.update(
    AWS_ACCESS_KEY_ID="local",
    AWS_SECRET_ACCESS_KEY="local",  # noqa: S106
    AWS_SESSION_TOKEN="local",  # noqa: S106
    AWS_DEFAULT_REGION="us-east-1",
    MAIN_TABLE="atria-dev-main",
    CARE_CONTEXT_TABLE="atria-dev-care-context",
    CALLS_TABLE="atria-dev-calls",
    COGNITO_ISSUER="https://local.invalid/pool",
    COGNITO_CLIENT_IDS="local",
    DEFAULT_TENANT_ID="t-cm-001",
    POWERTOOLS_SERVICE_NAME="atria",
    POWERTOOLS_LOG_LEVEL="WARNING",
    POWERTOOLS_TRACE_DISABLED="true",
)
os.environ.pop("AWS_PROFILE", None)

import boto3  # noqa: E402
import devkit  # noqa: E402
import jwt  # noqa: E402
import new_hospital  # noqa: E402
import seed_dev  # noqa: E402
from atria_spec import hospital, keys  # noqa: E402
from atria_spec import requests as shapes  # noqa: E402
from boto3.dynamodb.conditions import Key  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402
from local_sessions import sessions_at  # noqa: E402
from moto import mock_aws  # noqa: E402

TENANT = devkit.TENANT_ID
OPD = "u-rhb-opd"
ALWAYS = {"start": "00:00", "end": "23:50"}
MORNING = {"start": "08:00", "end": "12:00"}
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)

# Which service answers which route, first match first. Held to what is deployed
# by infra/tests/test_stacks.py.
SERVICES = (
    (r"/appointments/\{id\}/payment|/payments|/admin/payment-sandbox|/webhooks", None),
    (
        r"/me/export|/patients/me/|/appointments/|/appointments$|/feedback|/sessions/",
        "booking.appointments",
    ),
    (r"/clinics/\{id\}/(queue-policy|sessions)", "booking.appointments"),
    (r"/me|/hospitals", "identity.handler"),
    (r"/admin/(staff|patients)", "identity.staff"),
    (r"/admin/", "admin.settings"),
    (r"/patients", "patients.register"),
    (r"/clinicians/\{id\}/(availability|changes|hours|time-off)", "directory.availability"),
    (
        r"/clinicians|/clinics|/appointment-types|/capacity|/messages|/reports",
        "directory.clinicians",
    ),
    (r"/audit", "audit.log"),
)


def service_for(resource: str) -> str | None:
    return next((name for pattern, name in SERVICES if re.match(pattern, resource)), None)


# Asked before there is an account, so no authoriser stands in front of them.
OPEN = {("GET", "/hospitals/{code}")}
# A second hospital, set up like the first, and the code that joins it (ADR 0049).
PRACTICE = "t-cm-practice"
JOIN: dict[str, str] = {}

# One request at a time: the stand-in for DynamoDB is not made for more.
ONE_AT_A_TIME = threading.Lock()


def make_tables() -> None:
    client = boto3.client("dynamodb")
    # The unit and the day are one attribute; an index without a sort key says so.
    indexes = [
        (name, "clinicDay" if pk == "clinicId#date" else pk, None if sk == "none" else sk)
        for name, pk, sk, _ in keys.INDEXES
    ]
    attributes = {"pk", "sk"} | {name for _, pk, sk in indexes for name in (pk, sk) if name}
    client.create_table(
        TableName="atria-dev-main",
        KeySchema=[
            {"AttributeName": "pk", "KeyType": "HASH"},
            {"AttributeName": "sk", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": a, "AttributeType": "S"} for a in sorted(attributes)
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": name,
                "KeySchema": [
                    {"AttributeName": pk, "KeyType": "HASH"},
                    *([{"AttributeName": sk, "KeyType": "RANGE"}] if sk else []),
                ],
                "Projection": {"ProjectionType": "ALL"},
            }
            for name, pk, sk in indexes
        ],
        BillingMode="PAY_PER_REQUEST",
    )
    for name, sort in (("atria-dev-care-context", True), ("atria-dev-calls", False)):
        parts = [("pk", "HASH"), *([("sk", "RANGE")] if sort else [])]
        client.create_table(
            TableName=name,
            KeySchema=[{"AttributeName": a, "KeyType": k} for a, k in parts],
            AttributeDefinitions=[{"AttributeName": a, "AttributeType": "S"} for a, _ in parts],
            BillingMode="PAY_PER_REQUEST",
        )


def make_hospital() -> dict[str, str]:
    """Seed it, and return the staff: sign-in name to person."""
    pool = boto3.client("cognito-idp").create_user_pool(PoolName="local")["UserPool"]["Id"]
    os.environ["USER_POOL_ID"] = pool
    for unit in hospital.UNITS:
        open_for = ALWAYS if unit["clinicId"] == OPD else MORNING
        unit["openingHours"] = {str(day): dict(open_for) for day in range(7)}
    seed_dev.seed_table(tidy=False)
    table = devkit.main_table()
    from atria.data.repository import Repository

    JOIN["code"] = new_hospital.copy_set_up(
        Repository(table), table, source=TENANT, target=PRACTICE, name="Practice Hospital"
    )
    admin = person(table, "p-local-admin", "Sandrine", "Eyenga", roles=["TENANT_ADMIN"])
    staff = {"s.eyenga": admin}
    token = token_for(admin, second_factor=True)
    people = [
        (
            given,
            family,
            clinic,
            "CLINICIAN",
            {"specialty": what, "registrationYear": year, "languages": speaks},
        )
        for given, family, what, year, clinic, speaks in hospital.CLINICIANS
    ] + [
        (given, family, clinic, role, {})
        for given, family, clinic, role in hospital.DESK_AND_MANAGERS
    ]
    managers: dict[str, str] = {}
    for given, family, clinic, role, more in sorted(people, key=lambda p: p[3] != "CLINIC_MANAGER"):
        body = {
            "givenName": given,
            "familyName": family,
            "phoneE164": devkit.fictional_phone(),
            "clinicId": clinic,
            "roles": [role],
            **({"ordreNumber": f"CM-ONMC-DEV-{family.upper()}", **more} if more else {}),
        }
        made = asked("POST", "/admin/staff", token, body, expect=201)
        name = f"{given[0]}.{family}".lower()
        subject = subject_of(pool, made["signInName"])
        held = table.query(
            IndexName="PersonIndex", KeyConditionExpression=Key("cognitoSub").eq(subject)
        )
        staff[name] = held["Items"][0]["personId"]
        if role == "CLINIC_MANAGER":
            managers[clinic] = staff[name]
        if role == "CLINICIAN" and clinic in managers:
            asked(
                "PUT",
                f"/clinicians/{made['staffId']}/hours",
                token_for(managers[clinic]),
                {"days": {str(day): ALWAYS if clinic == OPD else MORNING for day in range(7)}},
                expect=200,
            )
    open_session(managers[OPD])
    return staff


def local_time() -> dt.datetime:
    return dt.datetime.now(tz=ZoneInfo("Africa/Douala"))


def let_midnight_pass() -> None:
    """A journey that began just before midnight would end on another day.

    Just after it, the first arrival window of a queue that opens at midnight
    would begin on the day before.
    """
    while (now := local_time()).time() >= dt.time(23, 45) or now.time() < dt.time(0, 10):
        print(f"{now:%H:%M} in Douala: waiting for the new day to be under way", flush=True)
        time.sleep(30)


def subject_of(pool: str, username: str) -> str:
    user = boto3.client("cognito-idp").admin_get_user(UserPoolId=pool, Username=username)
    return next(a["Value"] for a in user["UserAttributes"] if a["Name"] == "sub")


def open_session(manager: str) -> None:
    """Today's sessions, one after the other, by the unit's manager."""
    now = local_time()
    today = now.date().isoformat()
    for start, end in sessions_at(now.hour):
        body = {"date": today, "startTime": start, "endTime": end, "rosteredClinicianCount": 3}
        asked("POST", f"/clinics/{OPD}/sessions", token_for(manager), body, expect=201)


def person(table: object, person_id: str, given: str, family: str, *, roles: list[str]) -> str:
    table.put_item(
        Item={
            "pk": f"PERSON#{person_id}",
            "sk": "PERSON",
            "type": "PERSON",
            "personId": person_id,
            "cognitoSub": str(uuid.uuid4()),
            "givenName": given,
            "familyName": family,
            "memberships": [
                {
                    "staffMembershipId": f"s-{person_id}",
                    "tenantId": TENANT,
                    "roles": roles,
                    "status": "ACTIVE",
                }
            ],
            "patientProfiles": [],
        }
    )
    return person_id


# Each patient has a name of their own, so that a journey can find them in a list.
GIVEN = ("Amina", "Didier", "Estelle", "Felix", "Grace", "Hassan", "Irene", "Junior")
FAMILY = ("Ngo", "Foka", "Nana", "Etoa", "Tabe", "Bouba", "Mbi", "Kamga", "Sone", "Atem", "Djomo")
PATIENTS = itertools.count()


def new_patient() -> str:
    """Somebody who has an account, a confirmed number, and has read the terms."""
    from atria.core import terms

    n = next(PATIENTS)

    table = devkit.main_table()
    run = uuid.uuid4().hex[:8]
    person_id, profile_id = devkit.put_patient(table, run, email=f"amina.{run}@example.com")
    now = dt.datetime.now(tz=dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    said = {
        "cognitoSub": str(uuid.uuid4()),
        "givenName": GIVEN[n % len(GIVEN)],
        "familyName": FAMILY[n % len(FAMILY)],
        "dateOfBirth": "1990-05-14",
        "preferredLanguage": "en",
        "phoneVerifiedAt": now,
        "termsAcceptedAt": now,
        "termsVersion": terms.TERMS_VERSION,
        "memberships": [],
        "patientProfiles": [{"patientProfileId": profile_id, "tenantId": TENANT}],
    }
    table.update_item(
        Key={"pk": f"PERSON#{person_id}", "sk": "PERSON"},
        UpdateExpression="SET " + ", ".join(f"{name} = :{name}" for name in said),
        ExpressionAttributeValues={f":{name}": value for name, value in said.items()},
    )
    return person_id


def token_for(person_id: str, *, second_factor: bool = False) -> str:
    """The access token Cognito would give, as its trigger writes it (ADR 0017)."""
    from atria.services.identity import pre_token

    held = devkit.main_table().get_item(Key={"pk": f"PERSON#{person_id}", "sk": "PERSON"})["Item"]
    claims = pre_token.claims_from_person(pre_token.people().resolve(held["cognitoSub"]))
    now = int(time.time())
    return jwt.encode(
        {
            "sub": held["cognitoSub"],
            "iss": os.environ["COGNITO_ISSUER"],
            "client_id": "local",
            "token_use": "access",
            "username": held["cognitoSub"],
            "iat": now,
            "auth_time": now,
            "exp": now + 8 * 3600,
            **claims,
            **({"secondFactor": "true"} if second_factor else {}),
        },
        KEY,
        algorithm="RS256",
        headers={"kid": "local"},
    )


class _Keys:
    """The pool's published keys: the one made when this started."""

    def get_signing_key_from_jwt(self, _token: str) -> Any:
        return type("Signing", (), {"key": KEY.public_key()})()


def templates() -> list[tuple[str, str, re.Pattern[str]]]:
    from atria.core import audited

    known = {*audited.ROUTES, *audited.UNRECORDED}
    found = [
        (
            method,
            path,
            re.compile("^" + re.sub(r"\\\{(\w+)\\\}", r"(?P<\1>[^/]+)", re.escape(path)) + "$"),
        )
        for method, path in known
    ]
    # A fixed word before a parameter: /patients/me/appointments is not a patient.
    return sorted(found, key=lambda t: t[1].count("{"))


ROUTES: list[tuple[str, str, re.Pattern[str]]] = []


def answer(method: str, address: str, headers: dict[str, str], body: str) -> dict[str, Any]:
    """As API Gateway: find the route, ask the authoriser, call the service."""
    from atria.services.authoriser import handler as authoriser

    parts = urlsplit(address)
    if method == "POST" and parts.path == "/local/sign-in":
        return said(200, sign_in(json.loads(body or "{}")))
    if method == "POST" and parts.path == "/local/start-over":
        start_over()
        return said(200, {})
    if parts.path == "/local/ready":
        return said(200, {"staff": sorted(STAFF), "joinCode": JOIN["code"]})
    for verb, resource, pattern in ROUTES:
        found = pattern.match(parts.path) if verb == method else None
        service = service_for(resource) if found else None
        if found and service:
            break
    else:
        return said(403, {"message": "Missing Authentication Token"})
    context: dict[str, Any] = {}
    if (method, resource) not in OPEN:
        allowed = authoriser.handler(
            {
                "headers": headers,
                "methodArn": f"arn:aws:execute-api:local:0:api/dev/{method}{parts.path}",
            },
            None,
        )
        if allowed["policyDocument"]["Statement"][0]["Effect"] != "Allow":
            return said(
                401 if not headers.get("Authorization") else 403, {"message": "Unauthorized"}
            )
        context = {"authorizer": allowed["context"]}
    if not right_shape(method, resource, body):
        return said(400, WRONG_SHAPE)
    query = {
        name: values[-1] for name, values in parse_qs(parts.query, keep_blank_values=True).items()
    }
    event = {
        "httpMethod": method,
        "resource": resource,
        "path": parts.path,
        "headers": headers,
        "pathParameters": {name: unquote(value) for name, value in found.groupdict().items()}
        or None,
        "queryStringParameters": query or None,
        "body": body or None,
        "requestContext": {
            **context,
            "requestId": uuid.uuid4().hex,
            "identity": {"sourceIp": "127.0.0.1"},
        },
    }
    return dict(importlib.import_module(f"atria.services.{service}").handler(event, None))


# In the gateway's own words (infra/atria_infra/request_shapes.py).
WRONG_SHAPE = {
    "code": "invalid_request",
    "message": "That could not be read. Check what you entered, then try again.",
}


def right_shape(method: str, resource: str, body: str) -> bool:
    """What API Gateway turns away before a service runs, a missing body included."""
    from atria.core.errors import Invalid
    from atria.http.shapes import check

    name = shapes.BODIES.get((method, resource))
    if name is None or (method, resource) in shapes.BODY_OPTIONAL:
        return True
    try:
        check(json.loads(body), shapes.SHAPES[name])
    except (ValueError, Invalid):
        return False
    return True


STAFF: dict[str, str] = {}


def sign_in(asked_for: dict[str, Any]) -> dict[str, Any]:
    who = str(asked_for.get("as") or "patient")
    person_id = new_patient() if who == "patient" else STAFF[who]
    held = devkit.main_table().get_item(Key={"pk": f"PERSON#{person_id}", "sk": "PERSON"})["Item"]
    return {
        "accessToken": token_for(person_id, second_factor=who == "s.eyenga"),
        "personId": person_id,
        "name": f"{held['givenName']} {held['familyName']}",
    }


# What the tables held when the hospital had just opened.
OPENING: dict[str, Any] = {}


def tables() -> dict[str, Any]:
    from moto.core import DEFAULT_ACCOUNT_ID
    from moto.dynamodb.models import dynamodb_backends

    held = dynamodb_backends[DEFAULT_ACCOUNT_ID][os.environ["AWS_DEFAULT_REGION"]].tables
    return dict(held)


def start_over() -> None:
    """Back to the opening, so that one journey never meets what another left behind."""
    for name, table in tables().items():
        table.items = copy.deepcopy(OPENING[name])


def said(status: int, body: dict[str, Any]) -> dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body),
    }


def asked(
    method: str, path: str, token: str, body: dict[str, Any], *, expect: int
) -> dict[str, Any]:
    headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": uuid.uuid4().hex}
    result = answer(method, path, headers, json.dumps(body))
    if result["statusCode"] != expect:
        raise SystemExit(f"{method} {path}: {result['statusCode']} {result['body']}")
    return dict(json.loads(result["body"]))


class Server(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def respond(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length).decode() if length else ""
        with ONE_AT_A_TIME:
            try:
                result = answer(self.command, self.path, dict(self.headers.items()), body)
            except Exception:
                traceback.print_exc()
                result = said(500, {"message": "the local server failed; its window says why"})
        payload = str(result.get("body") or "").encode()
        self.send_response(int(result["statusCode"]))
        for name, value in (result.get("headers") or {}).items():
            self.send_header(name, str(value))
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = respond  # noqa: N815

    def log_message(self, *_args: object) -> None:
        """Quiet: a failure prints itself."""


class LocalServer(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        """A page that was closed drops its connection, which is no fault."""
        if not isinstance(sys.exception(), ConnectionError):
            super().handle_error(request, client_address)


def main() -> None:
    options = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    options.add_argument("--port", type=int, default=8800)
    port = options.parse_args().port
    let_midnight_pass()
    with mock_aws():
        from atria.services.authoriser import token as token_module

        token_module._jwks_client = lambda _issuer: _Keys()  # type: ignore[assignment]
        ROUTES.extend(templates())
        make_tables()
        STAFF.update(make_hospital())
        OPENING.update({name: copy.deepcopy(table.items) for name, table in tables().items()})
        # Only this computer, and a phone on its cable (adb reverse), can reach it.
        server = LocalServer(("127.0.0.1", port), Server)
        print(f"Atria's API is ready on http://127.0.0.1:{port}", flush=True)
        print("staff: " + ", ".join(sorted(STAFF)), flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
