"""What SMSPRO says became of a text (FR-MSG-04).

    POST /webhooks/smspro

The one caller is SMSPRO, which signs the exact body with the shared secret.
Only `message.delivered` and `message.failed` are final; the rest are answered
and dropped. A report about a message Atria has no row for yet is kept for the
sender to find.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from typing import Any

from aws_lambda_powertools import Logger

from atria.core.errors import AtriaError, Forbidden, Invalid
from atria.http import requests, responses
from atria.services.notify import smspro
from atria.services.notify.status import messages

logger = Logger(service="atria-smspro-reports")

SIGNATURE = "X-Signature"
DELIVERED = "message.delivered"
FAILED = "message.failed"


def signed_body(event: dict[str, Any]) -> bytes:
    """The exact bytes received, once their signature has been checked."""
    raw = str(event.get("body") or "")
    body = base64.b64decode(raw) if event.get("isBase64Encoded") else raw.encode()
    secret = smspro.credentials().webhook_secret
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    supplied = requests.header(event, SIGNATURE) or ""
    if not secret or not hmac.compare_digest(supplied.encode(), expected.encode()):
        raise Forbidden("the report is not signed by SMSPRO")
    return body


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        try:
            report = json.loads(signed_body(event))
        except ValueError as exc:
            raise Invalid("the report is not valid JSON") from exc
        if not isinstance(report, dict):
            raise Invalid("the report must be a JSON object")
        kind, message_id = report.get("event"), report.get("message_id")
        if kind in (DELIVERED, FAILED) and message_id:
            said: dict[str, Any] = {
                "delivered": kind == DELIVERED,
                "reason": None
                if kind == DELIVERED
                else str(report.get("error_code") or "not delivered"),
            }
            row = messages().reported(str(message_id), **said)
            if row is None:
                # It can come before the sender has saved the message.
                messages().reported_early(str(message_id), **said)
            logger.info("SMSPRO report", extra={"event": kind, "known": row is not None})
        return responses.ok({"received": True})
    except AtriaError as exc:
        return responses.error(exc)
