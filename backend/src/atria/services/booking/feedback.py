"""What patients say of their visits (FR-DIR-09, ADR 0011, ADR 0041).

    GET  /appointments/{id}/feedback    the patient's own answers, and until when
    POST /appointments/{id}/feedback    give them, once
    GET  /feedback?from=&to=&clinicId=&clinicianId=    what was said, by role
    POST /feedback/{id}/handled         a concern has been looked into

Who reads what:

    clinician        their own averages and comments, once enough people answered,
                     with nothing that says who or when
    unit manager     their unit's averages, and its concerns
    administrator    everything: every unit, every comment, every concern
    front desk       nothing

Only a concern names its visit, so that somebody can act on it, and the patient
is told so before sending one.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from atria.core import feedback as rules
from atria.core import permissions, schedule
from atria.core.errors import Conflict, Forbidden, Invalid, NotFound
from atria.core.permissions import Subject
from atria.core.principal import Principal
from atria.data import keys
from atria.data.intake import consent_item
from atria.data.people import new_id
from atria.data.repository import Item
from atria.http import audit, requests
from atria.services.booking.appointments import booking, subject_of

# The longest period one request reads, in months.
MOST_MONTHS = 13


def _visit(principal: Principal, event: dict[str, Any]) -> Item:
    """The caller's own visit. Staff reach nobody's answers from here."""
    visit = booking().appointment(principal.tenant_id, requests.path_parameter(event, "id"))
    if principal.patient_profile_id is None or (
        visit.get("patientProfileId") != principal.patient_profile_id
    ):
        raise Forbidden("only the patient answers for their visit")
    return visit


def _view(visit: Item, given: Item | None) -> dict[str, Any]:
    data = booking()
    tenant = data.tenant(str(visit["tenantId"]))
    return {
        "appointmentId": visit["appointmentId"],
        "until": rules.open_until(visit, tenant, now=data.now()),
        "given": {
            **{name: int(given[name]) for name in rules.SCORES},
            "wouldReturn": given["wouldReturn"],
            "comment": given.get("comment") or None,
            "flagged": given["flagged"],
            "submittedAt": given["submittedAt"],
        }
        if given
        else None,
    }


def own(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    visit = _visit(principal, event)
    permissions.require(principal, "feedback.read", subject_of(visit))
    key = keys.feedback(principal.tenant_id, str(visit["appointmentId"]))
    return _view(visit, booking().repository.get(key))


def give(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    visit = _visit(principal, event)
    permissions.require(principal, "feedback.submit", subject_of(visit))
    data = booking()
    tenant_id, visit_id = principal.tenant_id, str(visit["appointmentId"])
    rules.require_open(visit, data.tenant(tenant_id), now=data.now())
    said = rules.answers(requests.json_body(event))
    at = data.now().astimezone(dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    profile = data.patient_profile(tenant_id, str(visit["patientProfileId"]))
    # Sending it is the agreement: the page says who will read it.
    consent_key, consent = consent_item(
        subject_person_id=str(profile.get("personId") or principal.person_id),
        granted_by_person_id=principal.person_id,
        method="WEB",
        at=data.now(),
        purpose="FEEDBACK",
    )
    day = _day(visit)
    row: Item = {
        "type": "FEEDBACK",
        "feedbackId": new_id("fb"),
        "tenantId": tenant_id,
        "appointmentId": visit_id,
        "patientProfileId": visit["patientProfileId"],
        "clinicianProfileId": visit.get("clinicianProfileId"),
        "clinicId": visit.get("clinicId"),
        "reference": visit.get("reference"),
        "visitDay": day,
        "submittedAt": at,
        **said,
    }
    listing: Item = {
        "type": "FEEDBACK_LISTING",
        "tenantId": tenant_id,
        "appointmentId": visit_id,
        "clinicId": visit.get("clinicId"),
        "clinicianProfileId": visit.get("clinicianProfileId"),
        "visitDay": day,
    }
    data.repository.change_together(
        creates=[
            (keys.feedback(tenant_id, visit_id), row),
            (keys.feedback_listing(tenant_id, day[:7], visit_id), listing),
            (consent_key, consent),
        ],
        updates=[
            (
                keys.appointment(tenant_id, visit_id),
                {"feedbackAt": at},
                ("state", "COMPLETED"),
            )
        ],
        conflict="you have already answered for this visit",
    )
    return _view({**visit, "feedbackAt": at}, row)


def _day(visit: Item) -> str:
    """The visit's day on the clinic's own clock."""
    zone = booking().zone(str(visit["tenantId"]))
    start = dt.datetime.fromisoformat(str(visit["startAt"]).replace("Z", "+00:00"))
    return start.astimezone(zone).date().isoformat()


def _period(principal: Principal, event: dict[str, Any]) -> tuple[str, str]:
    """From and to, by the day of the visit: the last 90 days when nothing is asked."""
    data = booking()
    today = data.now().astimezone(data.zone(principal.tenant_id)).date()
    raw_to = requests.query_parameter(event, "to")
    raw_from = requests.query_parameter(event, "from")
    last = schedule.parse_date(raw_to, name="to") if raw_to else today
    first = schedule.parse_date(raw_from, name="from") if raw_from else last - dt.timedelta(days=89)
    if first > last:
        raise Invalid("from must come before to")
    if len(_months(first.isoformat(), last.isoformat())) > MOST_MONTHS:
        raise Invalid(f"ask for at most {MOST_MONTHS - 1} months at a time")
    return first.isoformat(), last.isoformat()


def _months(first: str, last: str) -> list[str]:
    year, month = int(first[:4]), int(first[5:7])
    found = []
    while f"{year:04d}-{month:02d}" <= last[:7]:
        found.append(f"{year:04d}-{month:02d}")
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return found


def _scope(principal: Principal, event: dict[str, Any]) -> tuple[str, str | None, str | None]:
    """Whose answers these are: the scope, and the unit and clinician it narrows to."""
    scope = permissions.require(principal, "feedback.read")
    clinic = requests.query_parameter(event, "clinicId") or None
    clinician = requests.query_parameter(event, "clinicianId") or None
    if scope == "tenant":
        return scope, clinic, clinician
    if scope == "clinic":
        if clinic and clinic != principal.clinic_id:
            raise Forbidden("that is another unit's")
        return scope, principal.clinic_id, clinician
    if principal.staff_id is None:
        raise Forbidden("a patient reads their own answers from the visit")
    if clinician and clinician != principal.staff_id:
        raise Forbidden("that is another clinician's")
    return scope, None, principal.staff_id


def read(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    scope, clinic, clinician = _scope(principal, event)
    first, last = _period(principal, event)
    data = booking()
    repo, tenant_id = data.repository, principal.tenant_id
    tenant = data.tenant(tenant_id)
    listed = [
        row
        for month in _months(first, last)
        for row in repo.query_partition(keys.feedback_listing(tenant_id, month, "").pk)
        if first <= str(row["visitDay"]) <= last
        and (clinic is None or row.get("clinicId") == clinic)
        and (clinician is None or row.get("clinicianProfileId") == clinician)
    ]
    wanted = [keys.feedback(tenant_id, str(row["appointmentId"])) for row in listed]
    held = repo.get_many(wanted)
    rows = [held[(k.pk, k.sk)] for k in wanted if (k.pk, k.sk) in held]
    least = rules.setting(tenant, "feedbackLeastAnswers")
    total = rules.figures(rows, least=least)
    shown: dict[str, Any] = {
        "from": first,
        "to": last,
        "scope": scope,
        "on": bool(tenant.get("qualityProgrammeEnabled")),
        "least": least,
        "total": total,
    }
    if scope == "own":
        return shown | {"comments": rules.comments(rows) if total["enough"] else []}
    shown["clinicians"] = _grouped(rows, "clinicianProfileId", least, _names(tenant_id, rows))
    # A concern about whoever is reading waits for somebody else.
    others = [r for r in rows if r.get("clinicianProfileId") != principal.staff_id]
    shown["concerns"] = _concerns(others)
    if scope == "tenant":
        units = {
            str(c["clinicId"]): str(c.get("name") or "")
            for c in repo.get_many(
                [keys.clinic(tenant_id, i) for i in sorted({str(r["clinicId"]) for r in rows})]
            ).values()
        }
        shown["units"] = _grouped(rows, "clinicId", least, units)
        shown["comments"] = rules.comments(rows)
    # A concern names its visit, so reading one is a read of that patient's record.
    audit.about(*sorted({str(r["patientProfileId"]) for r in others if r.get("flagged")}))
    return shown


def _grouped(
    rows: list[Item], field: str, least: int, names: dict[str, str]
) -> list[dict[str, Any]]:
    """The same figures for each clinician or unit, by name and never by score."""
    ids = {str(r[field]) for r in rows if r.get(field)}
    return [
        {
            field: one,
            "name": names.get(one) or None,
            **rules.figures([r for r in rows if r.get(field) == one], least=least),
        }
        for one in sorted(ids, key=lambda i: (names.get(i, "").casefold(), i))
    ]


def _names(tenant_id: str, rows: list[Item]) -> dict[str, str]:
    ids = sorted({str(r["clinicianProfileId"]) for r in rows if r.get("clinicianProfileId")})
    found = booking().repository.get_many([keys.clinician_profile(tenant_id, i) for i in ids])
    return {
        i: " ".join(
            str(found[(k.pk, k.sk)].get(name) or "") for name in ("givenName", "familyName")
        ).strip()
        for i in ids
        if ((k := keys.clinician_profile(tenant_id, i)).pk, k.sk) in found
    }


def _concerns(rows: list[Item]) -> list[dict[str, Any]]:
    """Those nobody has looked into first, then the newest."""
    flagged = sorted(
        (r for r in rows if r.get("flagged")), key=lambda r: str(r["submittedAt"]), reverse=True
    )
    return [
        {
            "appointmentId": r["appointmentId"],
            "reference": r.get("reference"),
            "visitDay": r["visitDay"],
            "clinicId": r.get("clinicId"),
            "clinicianProfileId": r.get("clinicianProfileId"),
            "comment": r.get("comment") or None,
            "submittedAt": r["submittedAt"],
            "handledAt": r.get("handledAt"),
        }
        for r in sorted(flagged, key=lambda r: bool(r.get("handledAt")))
    ]


def handled(principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """Somebody has looked into a concern. Who and when are kept, and it is not undone."""
    visit_id = requests.path_parameter(event, "id")
    repo = booking().repository
    key = keys.feedback(principal.tenant_id, visit_id)
    row = repo.get(key)
    clinic_id = str(row.get("clinicId") or "") if row else None
    scope = permissions.require(
        principal, "feedback.read", Subject(tenant_id=principal.tenant_id, clinic_id=clinic_id)
    )
    if scope not in ("clinic", "tenant"):
        raise Forbidden("a concern is for the unit's manager")
    if row is None or not row.get("flagged"):
        raise NotFound("no such concern")
    if row.get("clinicianProfileId") == principal.staff_id:
        # Nobody closes a concern about themselves.
        raise Forbidden("this concern is about you", detail={"rule": "OWN_CONCERN"})
    if row.get("handledAt"):
        raise Conflict("this concern has been looked into", detail={"rule": "HANDLED"})
    at = booking().now().astimezone(dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    repo.update_existing(
        key,
        set_values={"handledAt": at, "handledByPersonId": principal.person_id},
        what="feedback",
    )
    audit.about(str(row["patientProfileId"]))
    return {"appointmentId": visit_id, "handledAt": at}


def route(principal: Principal, event: dict[str, Any]) -> dict[str, Any] | None:
    method = str(event.get("httpMethod", "")).upper()
    resource = str(event.get("resource", ""))
    if resource.endswith("/appointments/{id}/feedback"):
        return give(principal, event) if method == "POST" else own(principal, event)
    if method == "GET" and resource == "/feedback":
        return read(principal, event)
    if method == "POST" and resource == "/feedback/{id}/handled":
        return handled(principal, event)
    return None
