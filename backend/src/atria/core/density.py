"""How busy each day is: the arithmetic behind the month and the year (FR-VIS-09).

Pure: given visits and opening hours, count. Nothing here reads the table and
nothing here names a patient.

Counted per clinic date:

    booked       visits not cancelled, whatever else became of them
    cancelled    visits cancelled by the patient or the clinic, or declined
    minutes      the time the booked ones take
    openMinutes  the time there was to book: the unit's opening hours that
                 day, once for each clinician, and none on a holiday it
                 closes for

How full a day is, is minutes out of openMinutes, the measure the week already
shows for each clinician. The hours and the clinicians are today's, because no
record is kept of what they were: an old day is measured against the unit as it
stands now.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Iterable
from typing import Any
from zoneinfo import ZoneInfo

from atria.core import schedule

# As the day and the week count them (web/src/staff/data.tsx).
CANCELLED = ("PATIENT_CANCELLED", "CLINIC_CANCELLED", "DECLINED")
# A procedure request that was never given a time is on no day (ADR 0026).
NOT_COUNTED = ("REQUESTED",)


def _instant(value: object) -> dt.datetime | None:
    try:
        return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


def minutes_of(visit: dict[str, Any]) -> int:
    """How long a visit takes, or 0 where it does not say."""
    start, end = _instant(visit.get("startAt")), _instant(visit.get("endAt"))
    if start is None or end is None or end <= start:
        return 0
    return round((end - start).total_seconds() / 60)


def open_minutes(
    opening_hours: object,
    day: dt.date,
    *,
    zone: ZoneInfo,
    holidays: frozenset[str],
    clinicians: int,
) -> int:
    """The time there is to book on one day, over everyone who works in the unit."""
    if schedule.on_holiday(day, holidays):
        return 0
    window = schedule.opening_window(opening_hours, day, zone=zone)
    if window is None:
        return 0
    return round((window.closes_at - window.opens_at).total_seconds() / 60) * clinicians


def by_day(
    visits: Iterable[dict[str, Any]], days: list[dt.date], *, zone: ZoneInfo
) -> dict[dt.date, dict[str, int]]:
    """The counts for each of these days, days with nobody on them included."""
    counted = {day: {"booked": 0, "cancelled": 0, "minutes": 0} for day in days}
    for visit in visits:
        start = _instant(visit.get("startAt"))
        if start is None or visit.get("state") in NOT_COUNTED:
            continue
        row = counted.get(start.astimezone(zone).date())
        if row is None:
            continue
        if visit.get("state") in CANCELLED:
            row["cancelled"] += 1
        else:
            row["booked"] += 1
            row["minutes"] += minutes_of(visit)
    return counted
