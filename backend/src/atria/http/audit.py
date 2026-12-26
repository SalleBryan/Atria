"""Recording staff access to patient data, in one place for every route.

The API wrapper (handler.api) calls `after` with each successful response.
Which requests are recorded is decided by the ROUTES table (core.audited)
rather than by each service remembering to, because a route that forgot would be a gap in
a legal record that nobody would notice (FR-PRV-06).

What is recorded:

    a staff request that returned patients' data, with every patient on it;
    a staff request that changed a patient's appointment;
    every other privileged change (staff accounts, hours, time off), and
    an export of the audit log itself.

A patient reading their own record is not recorded, and neither is a staff
member acting on their own appointment, which the services already treat as
the patient doing it (guard SELF_SUBJECT_DROPS_STAFF_SCOPE).

Recording a read fails closed: if the entry cannot be written the caller gets
a 500 rather than data nobody will know they saw. A change has already
happened by the time it is recorded, so a failure there is logged loudly
instead, and the caller still learns the outcome.

A screen that refreshes itself (the live queue) is recorded once per
viewing rather than once per refresh: a read that only repeats one recorded
moments ago, showing nobody new, is not written again (VIEWING_GAP). The
server decides this from what it has recorded, never from the request, so a
client cannot ask for a read to go unrecorded.

A service adds what only it knows: a flag through `note`, a patient the reply
does not name through `about`, and what a setting or a role was before and is
now through `changed`.

Every route is either in ROUTES or, with its reason, in UNRECORDED, and a test
holds the two against the API's own list, so a new route cannot be forgotten.
"""

from __future__ import annotations

import contextvars
import ipaddress
import json
from typing import Any

from aws_lambda_powertools import Logger

from atria.core.audited import READ, ROUTES, Route
from atria.core.principal import Principal
from atria.data import audit as store
from atria.data.repository import Repository
from atria.http import requests

logger = Logger(service="atria-audit")

MAX_REASON = 500
MAX_AGENT = 200

# Highest first: the role an entry names when an account holds several.
ROLE_ORDER = ("TENANT_ADMIN", "CLINIC_MANAGER", "CLINICIAN", "RECEPTIONIST")


# Response fields that carry appointments, each naming its patient.
LIST_FIELDS = ("appointments", "disrupted", "results", "messages", "payments")

_log: store.AuditLog | None = None
_flags: contextvars.ContextVar[tuple[str, ...]] = contextvars.ContextVar("audit_flags", default=())
_about: contextvars.ContextVar[tuple[str, ...]] = contextvars.ContextVar("audit_about", default=())
_changes: contextvars.ContextVar[tuple[dict[str, Any], ...]] = contextvars.ContextVar(
    "audit_changes", default=()
)


def audit_log() -> store.AuditLog:
    global _log
    if _log is None:
        _log = store.AuditLog(Repository())
    return _log


def use(log: store.AuditLog | None) -> None:
    """Point the recorder at a log, or back at the deployed table with None. For tests."""
    global _log
    _log = log


def note(*flags: str) -> None:
    """Add flags to the entry this request will write, if it writes one."""
    _flags.set(tuple(dict.fromkeys((*_flags.get(), *flags))))


def about(*patient_profile_ids: str) -> None:
    """Name the patients this request touched, where its reply does not."""
    _about.set(tuple(dict.fromkeys((*_about.get(), *(p for p in patient_profile_ids if p)))))


def changed(field: str, before: Any, after: Any) -> None:
    """Record what one field was and what it is now, when it did change."""
    if before != after:
        _changes.set((*_changes.get(), {"field": field, "before": before, "after": after}))


def compared(before: dict[str, Any], after: dict[str, Any]) -> None:
    """Record every field that differs between a record as it was and as it is."""
    for field in after:
        changed(field, before.get(field), after.get(field))


def begin() -> None:
    """Forget the last invocation's notes. A warm container runs many."""
    _flags.set(())
    _about.set(())
    _changes.set(())


def route_for(event: dict[str, Any]) -> Route | None:
    method = str(event.get("httpMethod", "")).upper()
    resource = str(event.get("resource", ""))
    for (verb, path), route in ROUTES.items():
        if verb == method and resource.endswith(path) and _same_depth(resource, path):
            return route
    return None


def _same_depth(resource: str, path: str) -> bool:
    # "/appointments" must not match "/patients/me/appointments".
    return resource.count("/") == path.count("/")


def patients_in(body: Any) -> list[str]:
    """Every patient profile a response names, in the order it names them."""
    if not isinstance(body, dict):
        return []
    found: list[str] = []
    if body.get("patientProfileId"):
        found.append(str(body["patientProfileId"]))
    for field in LIST_FIELDS:
        for item in body.get(field) or []:
            if not isinstance(item, dict):
                continue
            # A message names its patient through the visit it is about.
            named = item.get("patientProfileId") or (item.get("visit") or {}).get(
                "patientProfileId"
            )
            if named:
                found.append(str(named))
    return list(dict.fromkeys(found))


def clinic_in(body: Any, principal: Principal) -> str | None:
    """The clinic an entry belongs to, which is what a unit manager's view filters on."""
    if isinstance(body, dict):
        if body.get("clinicId"):
            return str(body["clinicId"])
        for field in LIST_FIELDS:
            for item in body.get(field) or []:
                if isinstance(item, dict) and item.get("clinicId"):
                    return str(item["clinicId"])
    return principal.clinic_id


def role_of(principal: Principal) -> str | None:
    return next((role for role in ROLE_ORDER if principal.has_role(role)), None)


def _forwarded_for(event: dict[str, Any], sender: str) -> str | None:
    """The address the web host says it was called from, or None when nothing was in between."""
    chain = [p.strip() for p in str(requests.header(event, "X-Forwarded-For") or "").split(",")]
    before = chain[: chain.index(sender)] if sender in chain else chain
    for address in reversed(before):
        try:
            return str(ipaddress.ip_address(address))
        except ValueError:
            continue
    return None


def source_of(event: dict[str, Any]) -> dict[str, str]:
    context = event.get("requestContext") or {}
    identity = context.get("identity") or {}
    ip = str(identity.get("sourceIp") or "")
    reported = _forwarded_for(event, ip)
    return {
        "ip": ip,
        # The web client's calls come through its host, whose address `ip` then
        # is. What the host says of the caller is kept apart: a caller who
        # skips the host can write anything there.
        **({"reportedIp": reported} if reported else {}),
        "userAgent": str(requests.header(event, "User-Agent") or "")[:MAX_AGENT],
        "requestId": str(context.get("requestId") or ""),
    }


def reason_in(event: dict[str, Any]) -> str | None:
    raw = event.get("body")
    if not raw:
        return None
    try:
        body = json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return None
    reason = body.get("reason") if isinstance(body, dict) else None
    return str(reason).strip()[:MAX_REASON] or None if reason else None


def entry_for(event: dict[str, Any], response: dict[str, Any]) -> dict[str, Any] | None:
    """The entry a response calls for, or None when there is nothing to record."""
    route = route_for(event)
    status = int(response.get("statusCode") or 0)
    if route is None or not 200 <= status < 300:
        return None
    try:
        principal = requests.principal_from(event)
    except Exception:
        return None
    if not principal.is_staff:
        return None

    try:
        body = json.loads(response.get("body") or "null")
    except (TypeError, json.JSONDecodeError):
        body = None

    patients = [
        p
        for p in dict.fromkeys((*patients_in(body), *_about.get()))
        if p != principal.patient_profile_id
    ]
    if route.patient_data and not patients:
        # Nobody else's data was on it: an empty day, or the actor's own visit.
        return None

    if route.noted_only and not _changes.get():
        return None
    if route.noted_only:
        subject_id = str(principal.staff_id or "")
    elif route.subject_param:
        subject_id = str((event.get("pathParameters") or {}).get(route.subject_param) or "")
    elif route.subject_field and isinstance(body, dict):
        subject_id = str(body.get(route.subject_field) or "")
    else:
        subject_id = ""

    log = audit_log()
    return store.entry_item(
        tenant_id=principal.tenant_id,
        occurred_at=log.now().isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        actor_person_id=principal.person_id,
        actor_staff_id=principal.staff_id,
        actor_role=role_of(principal),
        action=route.action,
        kind=route.kind,
        subject_type=route.subject_type,
        subject_id=subject_id,
        clinic_id=clinic_in(body, principal),
        patient_profile_ids=patients,
        reason=reason_in(event),
        flags=list(_flags.get()),
        source=source_of(event),
        status=status,
        changes=list(_changes.get()),
    )


def _remember(log: store.AuditLog, entry: dict[str, Any]) -> None:
    # The entry is written; failing to remember it only means the next
    # refresh is recorded too, so this never costs the caller their answer.
    try:
        log.remember_viewing(entry, recorded=True)
    except Exception:
        logger.exception("viewing not remembered", extra={"action": entry["action"]})


def after(event: dict[str, Any], response: dict[str, Any]) -> dict[str, Any]:
    """Record the request if it calls for it; the response, or a failure for a read."""
    route = route_for(event)
    if route is None:
        return response
    try:
        entry = entry_for(event, response)
        if entry is not None:
            log = audit_log()
            if route.refreshes and log.continues_viewing(entry):
                log.remember_viewing(entry, recorded=False)
                return response
            log.record(entry)
            if route.refreshes:
                _remember(log, entry)
    except Exception:
        logger.exception("audit entry not written", extra={"action": route.action})
        if route.kind == READ:
            raise
    return response
