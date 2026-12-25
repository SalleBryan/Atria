"""The API authoriser.

A request authoriser on every route. It verifies the token, resolves the
tenant, the person and the roles, and returns an allow or deny policy with the
caller in the context, so no service parses a token itself.

It answers who the caller is. Whether this caller may act on this record is
answered in the service, where the subject of the action is known: a
receptionist may read appointments, but only the ones in their clinic. The
service calls core.permissions.require with the subject to decide that.
"""

from __future__ import annotations

import os
import time
from typing import Any

from aws_lambda_powertools import Logger

from atria.core import permissions
from atria.core.errors import Unauthenticated
from atria.core.principal import Principal
from atria.services.authoriser import token as token_module

logger = Logger(service="atria-authoriser")

ISSUER = os.environ.get("COGNITO_ISSUER", "")
AUDIENCES = tuple(a for a in os.environ.get("COGNITO_CLIENT_IDS", "").split(",") if a)

# An administrator signs in again after this long, however often the session
# refreshed in between (FR-ACC-10). The administration client's refresh token
# lives a day; this holds the staff client to the same for an administrator.
ADMIN_SESSION_SECONDS = 24 * 3600

# Everybody else on the staff signs in once a working day. Their own client's
# refresh token lives as long; this holds a sign-in through the patients' page,
# whose session lasts a month, to the same.
STAFF_SESSION_SECONDS = 12 * 3600


def bearer_token(event: dict[str, Any]) -> str:
    """Pull the token out of the Authorization header, whatever its casing."""
    headers = event.get("headers") or {}
    for name, value in headers.items():
        if name.lower() == "authorization":
            parts = str(value).split()
            if len(parts) == 2 and parts[0].lower() == "bearer":
                return parts[1]
            return str(value)
    return ""


def policy(
    *, allow: bool, principal_id: str, method_arn: str, context: dict[str, str]
) -> dict[str, Any]:
    """An API Gateway authoriser policy.

    The resource is the whole API rather than the one method, so the policy can
    be cached across routes for the caller. The permission check itself happens
    per request in the service, which is where the subject of the action is
    known.
    """
    api_arn = _api_wildcard(method_arn)
    return {
        "principalId": principal_id,
        "policyDocument": {
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Action": "execute-api:Invoke",
                    "Effect": "Allow" if allow else "Deny",
                    "Resource": api_arn,
                }
            ],
        },
        "context": context,
    }


def _api_wildcard(method_arn: str) -> str:
    """Turn one method ARN into every method on that stage."""
    parts = method_arn.split("/")
    if len(parts) < 2:
        return method_arn
    return "/".join(parts[:2]) + "/*"


def context_for(principal: Principal) -> dict[str, str]:
    """Authoriser context is string only, so everything is flattened."""
    return {
        "personId": principal.person_id,
        "tenantId": principal.tenant_id,
        "roles": ",".join(principal.roles),
        "patientProfileId": principal.patient_profile_id or "",
        "staffId": principal.staff_id or "",
        "clinicId": principal.clinic_id or "",
        "phoneVerified": "true" if principal.phone_verified else "false",
        "languages": ",".join(principal.languages),
        "permissions": ",".join(sorted(permissions.granted_to(principal))),
        "secondFactor": "true" if principal.second_factor else "false",
    }


def admin_session_expired(claims: token_module.Claims, now: float) -> bool:
    """An administrator's sign-in is older than an administrator's session."""
    if "TENANT_ADMIN" not in claims.roles or claims.auth_time is None:
        return False
    return now - claims.auth_time > ADMIN_SESSION_SECONDS


def acting_roles(claims: token_module.Claims, now: float) -> tuple[str, ...]:
    """The token's roles, without a staff role whose working day is over."""
    if claims.auth_time is None or now - claims.auth_time <= STAFF_SESSION_SECONDS:
        return claims.roles
    return tuple(r for r in claims.roles if r in ("PATIENT", "TENANT_ADMIN"))


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """API Gateway request authoriser."""
    method_arn = str(event.get("methodArn", ""))
    try:
        claims = token_module.verify(bearer_token(event), issuer=ISSUER, audiences=AUDIENCES)
        # The staff membership, its clinic and the patient profile reach the
        # token through the pre-token trigger, which reads them from the person
        # record (ADR 0017). The service holds a staff caller to the record as it
        # is now (http.access).
        roles = acting_roles(claims, time.time())
        if not roles:
            raise Unauthenticated("the staff session has ended; sign in again")
        principal = Principal(
            person_id=claims.person_id,
            tenant_id=claims.tenant_id,
            roles=roles,
            staff_id=claims.staff_id,
            clinic_id=claims.clinic_id,
            patient_profile_id=claims.patient_profile_id,
            phone_verified=claims.phone_verified,
            languages=claims.languages,
            # Only an administrator's second factor is asked about.
            second_factor=claims.second_factor or "TENANT_ADMIN" not in claims.roles,
        )
        if admin_session_expired(claims, time.time()):
            raise Unauthenticated("the administrator session has ended; sign in again")
    except Unauthenticated as exc:
        logger.info("denied", extra={"reason": exc.message})
        # A deny policy rather than a raised Unauthorized, so the caller gets
        # 403 with no detail about which check failed.
        return policy(allow=False, principal_id="anonymous", method_arn=method_arn, context={})
    except ValueError as exc:
        # An unknown role in the token means the account is misprovisioned.
        logger.warning("denied", extra={"reason": str(exc)})
        return policy(allow=False, principal_id="anonymous", method_arn=method_arn, context={})

    logger.append_keys(tenant_id=principal.tenant_id, person_id=principal.person_id)
    logger.info("allowed", extra={"roles": list(principal.roles)})
    return policy(
        allow=True,
        principal_id=principal.person_id,
        method_arn=method_arn,
        context=context_for(principal),
    )
