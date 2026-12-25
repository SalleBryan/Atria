"""Whether the staff member behind a token still works here, asked on every request.

A token lives for up to an hour and says what the account could do when it was
given. Suspending somebody, or taking a role from them, has to count at once
(FR-ACC-18, ADR 0029): the hour after a colleague is sent away is the one that
matters. So the API wrapper reads the staff record of every staff caller, and
only the roles the record still holds reach the service.

A person who is also a patient goes on as a patient: their own care does not
end with their job.
"""

from __future__ import annotations

from typing import Any

from atria.core.errors import Forbidden
from atria.data import keys
from atria.data.repository import Repository

WORKING = ("ACTIVE", "INVITED")


def hold_to_record(event: dict[str, Any], repository: Repository) -> None:
    """Take from the request every staff role its account no longer holds."""
    context = (event.get("requestContext") or {}).get("authorizer") or {}
    staff_id, tenant_id = context.get("staffId"), context.get("tenantId")
    roles = [r for r in str(context.get("roles") or "").split(",") if r]
    if not staff_id or not tenant_id or not any(r != "PATIENT" for r in roles):
        return
    record = repository.get(keys.staff_membership(str(tenant_id), str(staff_id)), consistent=True)
    if record is None:
        # Records are ended, never removed; an account without one is refused by its service.
        return
    holds = (
        {str(r) for r in record.get("roles") or []}
        if str(record.get("status") or "ACTIVE") in WORKING
        else set()
    )
    kept = [r for r in roles if r == "PATIENT" or r in holds]
    if kept == roles:
        return
    if not kept:
        raise Forbidden("this account has been suspended or its role has changed; sign in again")
    context["roles"] = ",".join(kept)
    if kept == ["PATIENT"]:
        context["staffId"] = context["clinicId"] = ""
