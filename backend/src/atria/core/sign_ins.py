"""What a sign-in event says for the audit log (ADR 0037).

Cognito's own record of each sign-in reaches Atria through CloudTrail. It
names the account, the time, the address and the result, and hides the
password, the code and the tokens before anybody sees it, so nothing here
could keep one.

Pure: one event in, one attempt out, or None for an event that is only a step
on the way, such as the password being right with the code still to come.
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from typing import Any

SIGN_IN = "SIGN_IN"
"""The kind of these entries, beside READ and WRITE."""

OK = "sign_in.ok"
WRONG_PASSWORD = "sign_in.wrong_password"  # noqa: S105  an action's name
WRONG_CODE = "sign_in.wrong_code"
LOCKED = "sign_in.locked"
EXPIRED = "sign_in.expired"
SUSPENDED = "sign_in.suspended"
UNKNOWN = "sign_in.unknown"
REFUSED = "sign_in.refused"

TOO_MANY_TRIES = "TOO_MANY_TRIES"

# These two can be repeated by anybody at no cost to them, so they are written
# once in a while rather than each time: nobody can fill the log, or the bill.
SPACED = frozenset({LOCKED, UNKNOWN})
SPACE = dt.timedelta(minutes=10)

EVENTS = (
    "InitiateAuth",
    "RespondToAuthChallenge",
    "AdminInitiateAuth",
    "AdminRespondToAuthChallenge",
)
# A session renewing itself is not somebody signing in.
RENEWALS = frozenset({"REFRESH_TOKEN", "REFRESH_TOKEN_AUTH"})
# A new password that breaks the rules is a form filled in wrong, by somebody
# who is already past the password.
CHOOSING_A_PASSWORD = "NEW_PASSWORD_REQUIRED"  # noqa: S105  a challenge's name
WRONG_CODES = frozenset({"CodeMismatchException", "ExpiredCodeException"})
# Asking too fast, or a call that never reached an account.
NOT_AN_ATTEMPT = frozenset({"TooManyRequestsException", "InvalidParameterException"})

# The words Cognito uses for each refusal, in small letters.
REFUSALS = (
    ("attempts exceeded", LOCKED),
    ("temporary password has expired", EXPIRED),
    ("disabled", SUSPENDED),
    ("incorrect username or password", WRONG_PASSWORD),
)


@dataclass(frozen=True, slots=True)
class Attempt:
    event_id: str
    at: str
    """In UTC, as the audit log writes times."""
    action: str
    subject: str | None
    """The sign-in account, or None when the name typed has none."""
    client_id: str
    source: dict[str, str]


def _action(detail: dict[str, Any], asked: dict[str, Any]) -> str | None:
    error = str(detail.get("errorCode") or "")
    if not error:
        answer = detail.get("responseElements") or {}
        # Tokens are the end of a sign-in; anything else is its next question.
        return OK if answer.get("authenticationResult") else None
    if error in NOT_AN_ATTEMPT or asked.get("challengeName") == CHOOSING_A_PASSWORD:
        return None
    if error in WRONG_CODES:
        return WRONG_CODE
    said = str(detail.get("errorMessage") or "").lower()
    return next((action for words, action in REFUSALS if words in said), REFUSED)


def attempt(detail: dict[str, Any]) -> Attempt | None:
    """The attempt a CloudTrail record of a Cognito call describes, if it describes one."""
    asked = detail.get("requestParameters") or {}
    if detail.get("eventName") not in EVENTS or asked.get("authFlow") in RENEWALS:
        return None
    action = _action(detail, asked)
    if action is None:
        return None
    when = dt.datetime.fromisoformat(str(detail["eventTime"]).replace("Z", "+00:00"))
    return Attempt(
        event_id=str(detail["eventID"]),
        at=when.astimezone(dt.UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        action=action,
        subject=str((detail.get("additionalEventData") or {}).get("sub") or "") or None,
        client_id=str(asked.get("clientId") or ""),
        source={
            "ip": str(detail.get("sourceIPAddress") or ""),
            "userAgent": str(detail.get("userAgent") or "")[:200],
            "requestId": str(detail.get("requestID") or ""),
        },
    )
