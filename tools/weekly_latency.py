"""Did the API meet NFR-PERF-01 this week? Asked of CloudWatch, which already knows.

    python tools/weekly_latency.py                     the development API
    python tools/weekly_latency.py atria-production    another environment's

Another environment has an account and a region of its own: sign in to it and
set AWS_REGION first.

NFR-PERF-01: 95 per cent of reads in under 800 ms and 95 per cent of booking
requests in under 1,500 ms, measured at the API over a week of normal load. The
limits, and what a normal week is, are in spec/atria_spec/service_levels.py.

The answer is PASS, FAIL or TOO LITTLE DATA, first for all reads and all
bookings, then for each route. It rests on API Gateway's own Latency metric by
route, which counts every request to the millisecond: nothing is sampled, and
the reader's own network is not in it. A request refused or failed is usually
quick, and CloudWatch does not say how quick, so each one is taken as a fast
one and left out of both sides. That can only make the result look worse.

Reads metrics only: no request is sent to the API and no record is opened. One
run asks for a few hundred metrics, which costs under a cent.

Exit code: 0 for a pass, 1 for a fail, 2 for too little data.
"""

# boto3 clients are untyped, so they pass as Any throughout.
# ruff: noqa: ANN401

from __future__ import annotations

import sys
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import Enum
from typing import Any

from atria_spec.service_levels import (
    BOOKING_ROUTES,
    BOOKINGS,
    NORMAL_WEEK,
    READS,
    LatencyTarget,
    NormalWeek,
)

NAMESPACE = "AWS/ApiGateway"
DAY_SECONDS = 86_400
# The most one GetMetricData call takes.
QUERIES_A_CALL = 500


class Verdict(Enum):
    PASS = "PASS"  # noqa: S105  a verdict, not a password
    FAIL = "FAIL"
    TOO_LITTLE = "TOO LITTLE DATA"


EXIT_CODES = {Verdict.PASS: 0, Verdict.FAIL: 1, Verdict.TOO_LITTLE: 2}


@dataclass(frozen=True)
class Day:
    """One route, or several added up, on one day of the week."""

    requests: int = 0
    quick: int = 0
    errors: int = 0

    def __add__(self, other: Day) -> Day:
        return Day(
            self.requests + other.requests,
            self.quick + other.quick,
            self.errors + other.errors,
        )

    @property
    def answered(self) -> int:
        return max(0, self.requests - self.errors)


@dataclass(frozen=True)
class Judgement:
    verdict: Verdict
    answered: int
    share: float | None
    reasons: tuple[str, ...] = ()


def judge(days: Sequence[Day], target: LatencyTarget, week: NormalWeek = NORMAL_WEEK) -> Judgement:
    """Whether a week met the target, or why it cannot say."""
    total = sum(days, Day())
    answered = total.answered
    share = max(0, total.quick - total.errors) / answered if answered else None

    reasons = []
    fewest = week.fewest_requests(target)
    if answered < fewest:
        reasons.append(f"{answered} answered requests, and it takes {fewest} to tell")
    active = sum(1 for day in days if day.answered)
    if active < week.active_days:
        reasons.append(f"traffic on {active} of {week.days} days, and it takes {week.active_days}")
    busiest = max((day.answered for day in days), default=0)
    if answered and busiest / answered > week.busiest_day_share:
        reasons.append(
            f"one day held {busiest / answered:.0%} of it, "
            f"and the most is {week.busiest_day_share:.0%}"
        )
    if share is None or reasons:
        return Judgement(Verdict.TOO_LITTLE, answered, share, tuple(reasons))
    met = share >= target.share
    return Judgement(Verdict.PASS if met else Verdict.FAIL, answered, share)


def overall(verdicts: Iterable[Verdict]) -> Verdict:
    """The requirement is met when every part of it is; one miss is a miss."""
    found = list(verdicts)
    for worst in (Verdict.FAIL, Verdict.TOO_LITTLE):
        if worst in found:
            return worst
    return Verdict.PASS if found else Verdict.TOO_LITTLE


def target_of(method: str, path: str) -> LatencyTarget | None:
    if method == "GET":
        return READS
    return BOOKINGS if (method, path) in BOOKING_ROUTES else None


# ---------------------------------------------------------------- CloudWatch
@dataclass(frozen=True)
class Route:
    method: str
    path: str
    target: LatencyTarget
    dimensions: tuple[tuple[str, str], ...]


@dataclass(frozen=True)
class Week:
    route: Route
    days: tuple[Day, ...]
    p95: float
    slowest: float


def routes(cloudwatch: Any, api_name: str) -> list[Route]:
    """Every read and booking route that CloudWatch saw used in the last two weeks."""
    found = []
    pages = cloudwatch.get_paginator("list_metrics").paginate(
        Namespace=NAMESPACE,
        MetricName="Latency",
        Dimensions=[{"Name": "ApiName", "Value": api_name}, {"Name": "Method"}],
    )
    for page in pages:
        for metric in page["Metrics"]:
            names = {d["Name"]: d["Value"] for d in metric["Dimensions"]}
            target = target_of(names["Method"], names["Resource"])
            if target:
                found.append(
                    Route(names["Method"], names["Resource"], target, tuple(names.items()))
                )
    return sorted(found, key=lambda route: (route.method, route.path))


def measure(cloudwatch: Any, found: Sequence[Route], end: datetime, days: int) -> list[Week]:
    start = end - timedelta(days=days)
    whole = days * DAY_SECONDS
    asked = []
    for route in found:
        # A latency is a whole number of milliseconds and TC counts up to and
        # including its bound, so "under 800" is a bound of 799.
        quick = f"TC(:{route.target.within_ms - 1})"
        asked += [
            (route, "Latency", "SampleCount", DAY_SECONDS),
            (route, "Latency", quick, DAY_SECONDS),
            (route, "4XXError", "Sum", DAY_SECONDS),
            (route, "5XXError", "Sum", DAY_SECONDS),
            (route, "Latency", "p95", whole),
            (route, "Latency", "Maximum", whole),
        ]
    each = len(asked) // len(found) if found else 0

    values: list[dict[int, float]] = [{} for _ in asked]
    for first in range(0, len(asked), QUERIES_A_CALL):
        queries = [
            {
                "Id": f"q{first + n}",
                "MetricStat": {
                    "Metric": {
                        "Namespace": NAMESPACE,
                        "MetricName": metric,
                        "Dimensions": [{"Name": k, "Value": v} for k, v in route.dimensions],
                    },
                    "Period": period,
                    "Stat": stat,
                },
            }
            for n, (route, metric, stat, period) in enumerate(asked[first : first + QUERIES_A_CALL])
        ]
        pages = cloudwatch.get_paginator("get_metric_data").paginate(
            StartTime=start, EndTime=end, MetricDataQueries=queries
        )
        for page in pages:
            for result in page["MetricDataResults"]:
                series = values[int(result["Id"][1:])]
                for stamp, value in zip(result["Timestamps"], result["Values"], strict=True):
                    series[(stamp - start).days] = value

    weeks = []
    for n, route in enumerate(found):
        counts, quicks, refused, failed, p95, slowest = values[n * each : (n + 1) * each]
        if not counts:
            continue
        weeks.append(
            Week(
                route,
                tuple(
                    Day(
                        round(counts.get(day, 0)),
                        round(quicks.get(day, 0)),
                        round(refused.get(day, 0) + failed.get(day, 0)),
                    )
                    for day in range(days)
                ),
                max(p95.values(), default=0),
                max(slowest.values(), default=0),
            )
        )
    return weeks


# -------------------------------------------------------------------- report
def percent(share: float | None) -> str:
    return "-" if share is None else f"{share:.1%}"


def report(weeks: Sequence[Week]) -> Verdict:
    verdicts = []
    for target in (READS, BOOKINGS):
        mine = [week for week in weeks if week.route.target is target]
        per_day = [sum(day, Day()) for day in zip(*(week.days for week in mine), strict=True)]
        total = judge(per_day, target)
        verdicts.append(total.verdict)
        errors = sum(day.errors for day in per_day)
        print(
            f"{target.name}: {total.verdict.value}. {percent(total.share)} of "
            f"{total.answered} answered in under {target.within_ms} ms, "
            f"and it takes {target.share:.0%} ({errors} more were refused or failed)"
        )
        for reason in total.reasons:
            print(f"  {reason}")
        if mine:
            print(
                f"\n  {'route':46} {'answered':>8} {'errors':>6} {'in time':>8} "
                f"{'p95':>6} {'slowest':>8}  result"
            )
        for week in mine:
            own = judge(week.days, target)
            errors = sum(day.errors for day in week.days)
            print(
                f"  {week.route.method + ' ' + week.route.path:46} {own.answered:8} {errors:6} "
                f"{percent(own.share):>8} {week.p95:6.0f} {week.slowest:8.0f}  {own.verdict.value}"
            )
        print()
    return overall(verdicts)


def main(argv: list[str]) -> int:
    # Here, so that the judgement can be tested where boto3 is not installed.
    import boto3
    from devkit import PREFIX, REGION

    prefix = argv[0] if argv else PREFIX
    region = REGION if prefix == PREFIX else None  # None: the one AWS is set up with
    cloudwatch = boto3.client("cloudwatch", region_name=region)
    # CloudWatch lines its periods up with a start on the minute.
    end = datetime.now(UTC).replace(second=0, microsecond=0)
    print(f"{prefix}-api, the {NORMAL_WEEK.days} days to {end:%Y-%m-%d %H:%M} UTC\n")
    found = routes(cloudwatch, f"{prefix}-api")
    if not found:
        print(f"CloudWatch knows no route of it in {cloudwatch.meta.region_name}\n")
    weeks = measure(cloudwatch, found, end, NORMAL_WEEK.days)
    verdict = report(weeks)
    print(f"NFR-PERF-01 this week: {verdict.value}")
    return EXIT_CODES[verdict]


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
