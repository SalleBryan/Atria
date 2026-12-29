"""How many requests one person may make in a minute (NFR-SEC-05).

The API as a whole has a limit, which protects Atria but lets one account use
all of it: a script copying the register, or a page asking in a loop. So each
person has a count of their own, for every request and for those that change
something, in whichever app they use.

One small item per person and minute, in a table of its own (ADR 0046): the main
table tells the messages about every change to it, and a count is no news. It
expires by itself. When the count cannot be kept the request goes on, because a
limit that is broken must not close the hospital's desk.
"""

from __future__ import annotations

import os
import time
from typing import Any

import boto3
from aws_lambda_powertools import Logger
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from atria.core.errors import TooManyRequests

logger = Logger(service="atria", child=True)

TABLE_ENV, CALLS_ENV, WRITES_ENV = "CALLS_TABLE", "CALLS_PER_MINUTE", "WRITES_PER_MINUTE"
MINUTE = 60
KEPT_SECONDS = 10 * MINUTE

_table: Any = None


def use(table: Any) -> None:  # noqa: ANN401  a boto3 table, or a test's
    """For tests: the table to count in. None reads the environment again."""
    global _table
    _table = table


def _counts() -> Any:  # noqa: ANN401
    global _table
    if _table is None and os.environ.get(TABLE_ENV):
        # Counting is worth a moment, never a wait.
        patient = Config(connect_timeout=1, read_timeout=1, retries={"max_attempts": 1})
        _table = boto3.resource("dynamodb", config=patient).Table(os.environ[TABLE_ENV])
    return _table


def keep(event: dict[str, Any], *, now: float | None = None) -> None:
    """Count this request, and refuse it when its caller has made too many."""
    table = _counts()
    context = (event.get("requestContext") or {}).get("authorizer") or {}
    person, tenant = context.get("personId"), context.get("tenantId")
    if table is None or not person or not tenant:
        return
    at = time.time() if now is None else now
    minute = int(at // MINUTE)
    changes = str(event.get("httpMethod", "")).upper() != "GET"
    try:
        counted = table.update_item(
            Key={"pk": f"TENANT#{tenant}#PERSON#{person}#MINUTE#{minute}"},
            UpdateExpression="ADD calls :one, writes :write SET expiresAt = :gone",
            ExpressionAttributeValues={
                ":one": 1,
                ":write": int(changes),
                ":gone": minute * MINUTE + KEPT_SECONDS,
            },
            ReturnValues="UPDATED_NEW",
        )["Attributes"]
    except (BotoCoreError, ClientError):
        logger.exception("the request could not be counted, and goes on")
        return
    over = int(counted["calls"]) > int(os.environ.get(CALLS_ENV, "300")) or (
        changes and int(counted["writes"]) > int(os.environ.get(WRITES_ENV, "90"))
    )
    if over:
        logger.warning("a caller is over the limit", extra={"calls": int(counted["calls"])})
        wait = MINUTE - int(at % MINUTE)
        raise TooManyRequests(
            "that is a lot of requests in a short time; wait a minute, then go on",
            detail={"retryAfterSeconds": wait},
        )
