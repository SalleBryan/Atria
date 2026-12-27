"""Verifies FR-VIS-09: how busy each day is, counted for the month and the year."""

from __future__ import annotations

import datetime as dt
from zoneinfo import ZoneInfo

import pytest

from atria.core import density

ZONE = ZoneInfo("Africa/Douala")
MONDAY = dt.date(2026, 3, 2)
TUESDAY = MONDAY + dt.timedelta(days=1)
HOURS = {"0": {"start": "08:00", "end": "16:00"}}


def visit(start: str, end: str, state: str = "BOOKED") -> dict:
    return {"startAt": start, "endAt": end, "state": state}


def test_fr_vis_09_a_day_counts_its_visits_and_their_time():
    found = density.by_day(
        [
            visit("2026-03-02T08:00:00Z", "2026-03-02T08:30:00Z"),
            visit("2026-03-02T09:00:00Z", "2026-03-02T09:20:00Z", "COMPLETED"),
            visit("2026-03-02T10:00:00Z", "2026-03-02T10:30:00Z", "NO_SHOW"),
        ],
        [MONDAY],
        zone=ZONE,
    )
    assert found == {MONDAY: {"booked": 3, "cancelled": 0, "minutes": 80}}


@pytest.mark.parametrize("state", density.CANCELLED)
def test_a_cancelled_visit_is_counted_apart_and_takes_no_time(state):
    found = density.by_day(
        [visit("2026-03-02T08:00:00Z", "2026-03-02T08:30:00Z", state)], [MONDAY], zone=ZONE
    )
    assert found[MONDAY] == {"booked": 0, "cancelled": 1, "minutes": 0}


def test_a_visit_is_on_the_units_own_date():
    """23:30 UTC on Monday is 00:30 on Tuesday in Douala."""
    late = [visit("2026-03-02T23:30:00Z", "2026-03-03T00:00:00Z")]
    found = density.by_day(late, [MONDAY, TUESDAY], zone=ZONE)
    assert found[MONDAY]["booked"] == 0
    assert found[TUESDAY]["booked"] == 1


def test_what_was_never_given_a_time_is_on_no_day():
    odd = [
        visit("2026-03-02T08:00:00Z", "2026-03-02T08:30:00Z", "REQUESTED"),
        {"state": "BOOKED"},
        visit("2027-01-01T08:00:00Z", "2027-01-01T08:30:00Z"),
    ]
    assert density.by_day(odd, [MONDAY], zone=ZONE)[MONDAY]["booked"] == 0


def test_a_visit_that_does_not_say_its_end_counts_but_takes_no_time():
    found = density.by_day(
        [{"startAt": "2026-03-02T08:00:00Z", "state": "BOOKED"}], [MONDAY], zone=ZONE
    )
    assert found[MONDAY] == {"booked": 1, "cancelled": 0, "minutes": 0}


@pytest.mark.parametrize(
    ("day", "holidays", "clinicians", "minutes"),
    [
        (MONDAY, frozenset(), 1, 480),
        (MONDAY, frozenset(), 3, 1440),
        (MONDAY, frozenset(), 0, 0),
        (TUESDAY, frozenset(), 3, 0),
        (MONDAY, frozenset({"03-02"}), 3, 0),
    ],
    ids=["one", "three", "nobody works there", "closed that day", "a public holiday"],
)
def test_the_time_there_is_to_book(day, holidays, clinicians, minutes):
    found = density.open_minutes(HOURS, day, zone=ZONE, holidays=holidays, clinicians=clinicians)
    assert found == minutes


def test_a_unit_that_has_not_said_its_hours_has_none():
    found = density.open_minutes(None, MONDAY, zone=ZONE, holidays=frozenset(), clinicians=2)
    assert found == 0
