"""SMSPRO, a Cameroonian SMS gateway (https://v2.smspro.cm/docs/api).

One call: send a text to an MTN or Orange number. The key and the webhook
secret stay in Secrets Manager, and neither the key, the number nor the text
is ever put in an error, because errors are kept in the message log.
"""

from __future__ import annotations

import http.client
import json
import os
from dataclasses import dataclass

import boto3

HOST = "v2.smspro.cm"
SECRET_ENV = "SMSPRO_SECRET"  # noqa: S105  the name of a variable, not a secret
TIMEOUT_SECONDS = 15
MAX_RESPONSE_BYTES = 64 * 1024

# About this message or this number, so no retry changes it. Everything else
# (no credit, a bad key, an unknown sender, a limit, an outage) is raised to be
# retried and then parked on the dead letter queue, which alarms.
REFUSED = frozenset({400, 422})


class SmsproError(Exception):
    """A text SMSPRO did not accept."""

    def __init__(self, status: int | None, code: str = "") -> None:
        self.status = status
        super().__init__(f"SMSPRO answered {status or 'nothing'} {code}".strip())

    @property
    def permanent(self) -> bool:
        return self.status in REFUSED


@dataclass(frozen=True, repr=False)
class Credentials:
    api_key: str
    webhook_secret: str


_credentials: Credentials | None = None


def credentials() -> Credentials:
    """Read once per container. A rotated secret is picked up by the next one."""
    global _credentials
    if _credentials is None:
        found = boto3.client("secretsmanager").get_secret_value(SecretId=os.environ[SECRET_ENV])
        secret = json.loads(found["SecretString"])
        _credentials = Credentials(str(secret["apiKey"]), str(secret["webhookSecret"]))
    return _credentials


def use(given: Credentials | None) -> None:
    """For tests: the credentials to use."""
    global _credentials
    _credentials = given


def send(phone: str, text: str, *, sender: str) -> str:
    """Hand one text to SMSPRO and return its message identifier."""
    connection = http.client.HTTPSConnection(HOST, timeout=TIMEOUT_SECONDS)
    try:
        connection.request(
            "POST",
            "/api/v1/messages",
            body=json.dumps({"to": phone, "message": text, "from": sender}),
            headers={
                "Authorization": f"Bearer {credentials().api_key}",
                "Content-Type": "application/json",
            },
        )
        response = connection.getresponse()
        status, raw = response.status, response.read(MAX_RESPONSE_BYTES)
    except (OSError, http.client.HTTPException) as exc:
        raise SmsproError(None, type(exc).__name__) from None
    finally:
        connection.close()
    try:
        answer = json.loads(raw)
    except ValueError:
        answer = {}
    if not isinstance(answer, dict):
        answer = {}
    if status != 201:
        raise SmsproError(status, str(answer.get("error_code") or "")[:60])
    # Accepted. Without an identifier it still went, so it must not be retried.
    return str(answer.get("message_id") or "")
