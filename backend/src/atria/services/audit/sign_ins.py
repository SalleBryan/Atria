"""Staff sign-ins, and the ones that failed, into the audit log (ADR 0037).

EventBridge hands over Cognito's own record of a sign-in a few minutes after
it happened. Nothing here is on the sign-in's path, so a fault delays an entry
and never keeps a colleague out.

Written down: every attempt on a staff account, through whichever page it was
made, and an attempt with no staff account behind it when it was made at a
staff page. A patient signing in is never written down. An entry says who,
when, how it ended and from where. The password, the code and the name that
was typed are not in the record Cognito gives, so they cannot be in the entry.
"""

from __future__ import annotations

import os
from typing import Any

from aws_lambda_powertools import Logger

from atria.core import sign_ins
from atria.core.errors import Conflict
from atria.data.audit import AuditLog, entry_item
from atria.data.people import People
from atria.data.repository import Item, Repository
from atria.http.audit import ROLE_ORDER

logger = Logger(service="atria-sign-ins")

_log: AuditLog | None = None


def log() -> AuditLog:
    global _log
    if _log is None:
        _log = AuditLog(Repository())
    return _log


def use(audit_log: AuditLog | None) -> None:
    """Point at a log, or back at the deployed table with None. For tests."""
    global _log
    _log = audit_log


def staff_membership(person: Item | None) -> Item | None:
    """The staff account behind a person, a working one first.

    A suspended one counts: somebody trying it is what the log is for.
    """
    memberships = list((person or {}).get("memberships") or [])
    memberships.sort(key=lambda m: m.get("status") not in ("ACTIVE", "INVITED"))
    return memberships[0] if memberships else None


def entry_for(attempt: sign_ins.Attempt) -> Item | None:
    person = People(log().repository).by_cognito_sub(attempt.subject) if attempt.subject else None
    membership = staff_membership(person)
    action = attempt.action
    if person is None or membership is None:
        if attempt.client_id not in os.environ["STAFF_CLIENT_IDS"].split(","):
            return None
        # Nobody on the staff. Which patient it was, if one, is not the log's business.
        action, person, membership = sign_ins.UNKNOWN, {}, {}
    roles = membership.get("roles") or []
    return entry_item(
        tenant_id=str(membership.get("tenantId") or os.environ["DEFAULT_TENANT_ID"]),
        occurred_at=attempt.at,
        actor_person_id=str(person.get("personId") or ""),
        actor_staff_id=membership.get("staffMembershipId"),
        actor_role=next((role for role in ROLE_ORDER if role in roles), None),
        action=action,
        kind=sign_ins.SIGN_IN,
        subject_type="STAFF",
        subject_id=str(membership.get("staffMembershipId") or ""),
        clinic_id=membership.get("clinicId"),
        patient_profile_ids=[],
        reason=None,
        flags=[sign_ins.TOO_MANY_TRIES] if action == sign_ins.LOCKED else [],
        source=attempt.source,
        status=200 if action == sign_ins.OK else 401,
        # Cognito's own number for the event, so one delivered twice is one entry.
        audit_entry_id=f"au-{attempt.event_id}",
    )


def record(attempt: sign_ins.Attempt) -> str:
    entry = entry_for(attempt)
    if entry is None:
        return "not staff"
    spaced = entry["action"] in sign_ins.SPACED
    if spaced and log().written_within(entry, sign_ins.SPACE):
        return "already said"
    try:
        log().record(entry)
    except Conflict:
        return "already written"
    if spaced:
        log().remember_written(entry)
    return str(entry["action"])


def handler(event: dict[str, Any], _context: Any) -> dict[str, str]:
    """One "AWS API Call via CloudTrail" event about Cognito."""
    attempt = sign_ins.attempt(event.get("detail") or {})
    outcome = record(attempt) if attempt else "not an attempt"
    logger.info("sign-in event", extra={"outcome": outcome, "at": attempt.at if attempt else None})
    return {"outcome": outcome}
