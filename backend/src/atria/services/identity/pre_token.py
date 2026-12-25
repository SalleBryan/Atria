"""Cognito pre-token generation trigger.

Cognito puts custom attributes in the id token but not in the access token, and
the API authorises on the access token. This trigger writes who the caller is
into both tokens, so the authoriser can resolve them from the token alone with
no query on the request path (ADR 0017).

Claims come from the person record and from nowhere else: the staff membership
is the source of truth for roles, the clinic bounds every clinic scoped
permission, and the patient profile is what "own" means for a patient. The
account's own attributes are never read for this. Anyone may register, and what
a person can write on their own account must not say who they are: an account
with no record carries no claims, and the authoriser refuses it.

Roles reaching the token here is what makes a role change take effect at the
next sign-in and not before (ADR 0015).

An administrator's token also says whether their account has an
authenticator enabled (FR-ACC-11). Cognito requires an enabled authenticator
at every sign-in, so the account's setting is what the token reports. It is
read from Cognito rather than from the table: a person could switch their
authenticator off with their own access token, and the next token must then
say so.

Trigger version V2_0, which is what allows access token customisation.
"""

from __future__ import annotations

from typing import Any

import boto3
from atria_spec import roles as spec
from aws_lambda_powertools import Logger

from atria.data.people import People
from atria.data.repository import Repository

logger = Logger(service="atria-pre-token")

# The roles whose token must say whether a second factor is enabled.
SECOND_FACTOR_ROLES = frozenset({"TENANT_ADMIN"})
TOTP = "SOFTWARE_TOKEN_MFA"

_people: People | None = None
_cognito: Any = None


def cognito() -> Any:
    global _cognito
    if _cognito is None:
        _cognito = boto3.client("cognito-idp")
    return _cognito


def totp_enabled(event: dict[str, Any]) -> bool:
    """Whether the account behind this sign-in has an authenticator enabled.

    A lookup that fails says no: the administrator then signs in without their
    powers and is asked to set one up, which is safe, where saying yes on a
    failure would not be."""
    try:
        user = cognito().admin_get_user(
            UserPoolId=str(event.get("userPoolId") or ""), Username=str(event.get("userName") or "")
        )
    except Exception:
        logger.exception("could not read the account's second factor")
        return False
    return TOTP in (user.get("UserMFASettingList") or [])


def people() -> People:
    """Built on first use, then reused for the life of the container."""
    global _people
    if _people is None:
        _people = People(Repository())
    return _people


def claims_from_person(resolved: Any) -> dict[str, str]:
    """The claims a resolved person yields. Empty values are left out."""
    claims: dict[str, str] = {"personId": resolved.person_id}
    if resolved.tenant_id:
        claims["tenantId"] = resolved.tenant_id
    roles = [r for r in resolved.roles if r in spec.ROLES]
    if roles:
        claims["roles"] = ",".join(roles)
    if resolved.staff_id:
        claims["staffId"] = resolved.staff_id
    if resolved.clinic_id:
        claims["clinicId"] = resolved.clinic_id
    if resolved.patient_profile_id:
        claims["patientProfileId"] = resolved.patient_profile_id
    if resolved.phone_verified:
        claims["phoneVerified"] = "true"
    if resolved.languages:
        claims["languages"] = ",".join(resolved.languages)
    return claims


def resolve_claims(event: dict[str, Any]) -> dict[str, str]:
    attributes = (event.get("request") or {}).get("userAttributes") or {}
    subject = str(attributes.get("sub") or "")
    if not subject:
        logger.error("no subject on the token event")
        return {}

    # A record that cannot be read stops the sign-in, which can be tried again.
    # Letting it through would give an hour of refusals with no explanation.
    resolved = people().resolve(subject)
    if resolved is None:
        logger.warning("no person record for this account", extra={"subject": subject})
        return {}
    return claims_from_person(resolved)


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Write the caller into the access token and the id token."""
    claims = resolve_claims(event)
    roles = set(claims.get("roles", "").split(","))
    if roles & SECOND_FACTOR_ROLES and totp_enabled(event):
        claims["secondFactor"] = "true"
    logger.info(
        "claims added",
        extra={"claims": sorted(claims), "trigger": event.get("triggerSource")},
    )
    event["response"] = {
        "claimsAndScopeOverrideDetails": {
            "accessTokenGeneration": {"claimsToAddOrOverride": claims},
            "idTokenGeneration": {"claimsToAddOrOverride": claims},
        }
    }
    return event
