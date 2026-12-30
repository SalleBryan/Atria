"""The judgement in tools/weekly_latency.py: did a week meet NFR-PERF-01, or can it not say."""

from __future__ import annotations

import importlib.util
import pathlib
import sys
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from types import ModuleType
from typing import Any

import pytest
from atria_spec.service_levels import BOOKINGS, NORMAL_WEEK, READS

TOOL = pathlib.Path(__file__).parents[2] / "tools" / "weekly_latency.py"


@pytest.fixture(scope="module")
def tool() -> Iterator[ModuleType]:
    spec = importlib.util.spec_from_file_location("weekly_latency", TOOL)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules["weekly_latency"] = module  # dataclasses look their module up by name
    spec.loader.exec_module(module)
    yield module
    del sys.modules["weekly_latency"]


def week_of(tool: ModuleType, requests: int, quick: int, errors: int = 0, active: int = 5) -> list[Any]:
    """The same day `active` times over, then days with nothing."""
    return [tool.Day(requests, quick, errors)] * active + [tool.Day()] * (7 - active)


def test_the_limits_are_the_requirements() -> None:
    assert (READS.within_ms, READS.share) == (800, 0.95)
    assert (BOOKINGS.within_ms, BOOKINGS.share) == (1_500, 0.95)
    assert NORMAL_WEEK.fewest_requests(READS) == 59


@pytest.mark.parametrize(("quick", "verdict"), [(100, "PASS"), (95, "PASS"), (94, "FAIL"), (0, "FAIL")])
def test_a_full_week_passes_at_the_target_and_fails_just_under_it(
    tool: ModuleType, quick: int, verdict: str
) -> None:
    judged = tool.judge(week_of(tool, 100, quick), READS)
    assert judged.verdict.value == verdict
    assert judged.answered == 500
    assert judged.share == pytest.approx(quick / 100)
    assert judged.reasons == ()


def test_too_few_requests_is_no_answer_even_when_all_were_quick(tool: ModuleType) -> None:
    judged = tool.judge(week_of(tool, 11, 11), READS)
    assert judged.verdict is tool.Verdict.TOO_LITTLE
    assert "55 answered requests, and it takes 59" in judged.reasons[0]


def test_a_week_with_too_few_days_is_no_answer(tool: ModuleType) -> None:
    judged = tool.judge(week_of(tool, 100, 100, active=4), READS)
    assert judged.verdict is tool.Verdict.TOO_LITTLE
    assert judged.reasons == ("traffic on 4 of 7 days, and it takes 5",)


def test_one_burst_is_not_a_normal_week(tool: ModuleType) -> None:
    """A smoke run on a quiet week would otherwise answer for all of it."""
    days = [tool.Day(500, 500), *[tool.Day(20, 20)] * 6]
    judged = tool.judge(days, READS)
    assert judged.verdict is tool.Verdict.TOO_LITTLE
    assert "one day held 81% of it" in judged.reasons[0]


def test_an_error_does_not_count_as_a_quick_answer(tool: ModuleType) -> None:
    """90 of 100 real answers in time, which 100 quick refusals would have hidden."""
    judged = tool.judge(week_of(tool, 200, 190, errors=100), READS)
    assert judged.verdict is tool.Verdict.FAIL
    assert judged.answered == 500
    assert judged.share == pytest.approx(0.9)


@pytest.mark.parametrize("days", [[], [(0, 0, 0)] * 7, [(100, 0, 100)] * 7, [(1, 0, 2)] * 7])
def test_nothing_answered_is_no_answer(tool: ModuleType, days: list[tuple[int, int, int]]) -> None:
    judged = tool.judge([tool.Day(*day) for day in days], READS)
    assert judged.verdict is tool.Verdict.TOO_LITTLE
    assert judged.share is None


def test_the_week_is_met_only_when_reads_and_bookings_both_are(tool: ModuleType) -> None:
    good, bad, unknown = tool.Verdict.PASS, tool.Verdict.FAIL, tool.Verdict.TOO_LITTLE
    assert tool.overall([good, good]) is good
    assert tool.overall([good, unknown]) is unknown
    assert tool.overall([unknown, bad]) is bad
    assert tool.overall([]) is unknown


def test_which_requests_are_judged(tool: ModuleType) -> None:
    assert tool.target_of("GET", "/clinicians") is READS
    assert tool.target_of("POST", "/appointments") is BOOKINGS
    assert tool.target_of("POST", "/admin/staff") is None


class CloudWatch:
    """Answers as CloudWatch does: newest first, and nothing for a day without traffic."""

    def __init__(self, end: datetime) -> None:
        self.start = end - timedelta(days=7)
        self.stats: set[str] = set()

    def get_paginator(self, _name: str) -> CloudWatch:
        return self

    def paginate(
        self, *, MetricDataQueries: list[dict[str, Any]], **_window: datetime
    ) -> list[dict[str, Any]]:  # noqa: N803
        results = []
        for query in MetricDataQueries:
            ask = query["MetricStat"]
            name, stat = ask["Metric"]["MetricName"], ask["Stat"]
            self.stats.add(stat)
            if ask["Period"] == 7 * 86_400:
                points = {0: 700.0 if stat == "p95" else 900.0}
            elif name == "Latency":
                points = {6: 10.0, 1: 4.0} if stat == "SampleCount" else {6: 9.0, 1: 4.0}
            else:
                points = {6: 1.0, 1: 0.0}
            stamps = [self.start + timedelta(days=day) for day in points]
            results.append({"Id": query["Id"], "Timestamps": stamps, "Values": list(points.values())})
        return [{"MetricDataResults": results}]


def test_cloudwatch_days_are_put_in_their_places(tool: ModuleType) -> None:
    end = datetime(2026, 12, 30, 18, 0, tzinfo=UTC)
    cloudwatch = CloudWatch(end)
    route = tool.Route("GET", "/me", READS, (("ApiName", "atria-dev-api"),))
    (week,) = tool.measure(cloudwatch, [route], end, 7)
    assert week.days[1] == tool.Day(4, 4, 0)
    assert week.days[6] == tool.Day(10, 9, 2)
    assert sum(day.requests for day in week.days) == 14
    assert (week.p95, week.slowest) == (700, 900)
    # Under 800 ms: TC counts its upper bound in, and a latency is a whole number.
    assert "TC(:799)" in cloudwatch.stats


def test_a_week_with_no_traffic_at_all_still_answers(
    tool: ModuleType, capsys: pytest.CaptureFixture[str]
) -> None:
    assert tool.measure(CloudWatch(datetime.now(UTC)), [], datetime.now(UTC), 7) == []
    assert tool.report([]) is tool.Verdict.TOO_LITTLE
    assert "TOO LITTLE DATA" in capsys.readouterr().out
