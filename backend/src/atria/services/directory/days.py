"""How busy each day is, for the month and the year (FR-VIS-09, ADR 0008).

    GET /clinics/{id}/days?from=&to=        one unit, up to a year
    GET /clinicians/{id}/days?from=&to=     one clinician, up to a year

appointment.read decides, as for the day and the week these lead to: a
clinician reaches their own, the desk and a manager their unit, an
administrator any unit. The answer is counts and nobody is named, so like the
weekly report it is not an audit entry.

A unit's visits are filed under one date each, so a unit's year is one small
query a day. That is why a call takes one unit and never the whole hospital:
an administrator's page asks for each unit and adds them up. Days before the
first day of use, and beyond the furthest anything is booked, are answered
without being read.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from atria.core import density, permissions, schedule
from atria.core.errors import Invalid, NotFound
from atria.core.permissions import Subject
from atria.core.principal import Principal
from atria.data.booking import AHEAD_DAYS, Booking
from atria.data.people import People
from atria.http import requests
from atria.services.directory.report import first_day
from atria.services.directory.schedule import local_range

# A year and its leap day, which is the widest view a schedule offers.
MAX_DAYS = 366


def asked_for(event: dict[str, Any], today: dt.date) -> list[dt.date]:
    """The dates asked for, this month where none are."""
    raw_from = requests.query_parameter(event, "from")
    raw_to = requests.query_parameter(event, "to")
    first = schedule.parse_date(raw_from, name="from") if raw_from else today.replace(day=1)
    if raw_to:
        last = schedule.parse_date(raw_to, name="to")
    else:
        last = (first.replace(day=28) + dt.timedelta(days=4)).replace(day=1) - dt.timedelta(days=1)
    if last < first:
        raise Invalid("to is before from")
    if (last - first).days + 1 > MAX_DAYS:
        raise Invalid("that range is wider than a year", detail={"maximumDays": MAX_DAYS})
    return [first + dt.timedelta(days=n) for n in range((last - first).days + 1)]


def _answer(
    visits: list[dict[str, Any]],
    days: list[dt.date],
    *,
    clinic: dict[str, Any] | None,
    clinicians: int,
    data: Booking,
    tenant_id: str,
) -> dict[str, Any]:
    zone = data.zone(tenant_id)
    holidays = data.holidays(tenant_id, clinic) if clinic else frozenset()
    counted = density.by_day(visits, days, zone=zone)
    return {
        "from": days[0].isoformat(),
        "to": days[-1].isoformat(),
        "timezone": str(zone),
        "firstDay": first_day(data, tenant_id),
        "days": [
            {
                "date": day.isoformat(),
                **counted[day],
                "openMinutes": density.open_minutes(
                    (clinic or {}).get("openingHours"),
                    day,
                    zone=zone,
                    holidays=holidays,
                    clinicians=clinicians,
                ),
            }
            for day in days
        ],
    }


def unit_days(
    principal: Principal, event: dict[str, Any], *, data: Booking, people: People
) -> dict[str, Any]:
    clinic_id = requests.path_parameter(event, "id")
    clinic = data.clinic(principal.tenant_id, clinic_id)
    permissions.require(
        principal, "appointment.read", Subject(tenant_id=principal.tenant_id, clinic_id=clinic_id)
    )
    today = data.now().astimezone(data.zone(principal.tenant_id)).date()
    days = asked_for(event, today)
    began = first_day(data, principal.tenant_id)
    furthest = today + dt.timedelta(days=AHEAD_DAYS)
    visits = [
        visit
        for day in days
        if began is not None and began <= day.isoformat() and day <= furthest
        for visit in data.clinic_day(principal.tenant_id, clinic_id, day.isoformat())
    ]
    working = people.clinicians(principal.tenant_id, clinic_id=clinic_id)
    return {
        "clinicId": clinic_id,
        **_answer(
            visits,
            days,
            clinic=clinic,
            clinicians=len(working),
            data=data,
            tenant_id=principal.tenant_id,
        ),
    }


def clinician_days(
    principal: Principal, event: dict[str, Any], *, data: Booking, people: People
) -> dict[str, Any]:
    clinician_id = requests.path_parameter(event, "id")
    membership = people.staff(principal.tenant_id, clinician_id)
    if "CLINICIAN" not in membership.get("roles", []):
        # As the calendar answers: a refusal does not say another kind of
        # staff account has this identifier.
        raise NotFound("no such clinician")
    clinic_id = str(membership.get("clinicId") or "")
    permissions.require(
        principal,
        "appointment.read",
        Subject(
            tenant_id=principal.tenant_id, clinician_profile_id=clinician_id, clinic_id=clinic_id
        ),
    )
    zone = data.zone(principal.tenant_id)
    days = asked_for(event, data.now().astimezone(zone).date())
    since, until = local_range(days[0], days[-1], zone=zone)
    return {
        "clinicianProfileId": clinician_id,
        "clinicId": clinic_id,
        **_answer(
            data.calendar(principal.tenant_id, clinician_id, since=since, until=until),
            days,
            clinic=data.clinic(principal.tenant_id, clinic_id) if clinic_id else None,
            clinicians=1,
            data=data,
            tenant_id=principal.tenant_id,
        ),
    }
