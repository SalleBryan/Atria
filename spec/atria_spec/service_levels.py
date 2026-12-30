"""How fast the API has to answer, and what counts as a week it can be judged on.

NFR-PERF-01: 95 per cent of read requests complete in under 800 ms and 95 per
cent of booking requests in under 1,500 ms, measured at the API over a week of
normal load. tools/weekly_latency.py judges a week by these figures, and the
infrastructure's weekly alarm and tools/smoke_latency.py use the same limit.
"""

from __future__ import annotations

import math
from dataclasses import dataclass


@dataclass(frozen=True)
class LatencyTarget:
    name: str
    within_ms: int
    """A request counts when it completes in under this many milliseconds."""
    share: float
    """The part of the requests that has to."""


READS = LatencyTarget("reads", within_ms=800, share=0.95)
BOOKINGS = LatencyTarget("bookings", within_ms=1_500, share=0.95)

# What takes a time or a place in a queue. Every GET is a read.
BOOKING_ROUTES = frozenset(
    {
        ("POST", "/appointments"),
        ("POST", "/appointments/{id}/reschedule"),
        ("POST", "/sessions/{id}/tickets"),
    }
)


@dataclass(frozen=True)
class NormalWeek:
    """The least a week must hold before its figures say anything about real use."""

    days: int = 7
    active_days: int = 5
    """Days with at least one request: a working week."""
    busiest_day_share: float = 0.5
    """No day may hold more than this part of the week: more is a test run, not use."""
    chance: float = 0.05
    """How unlikely a perfect run must be, by luck, for an API that just misses the target."""

    def fewest_requests(self, target: LatencyTarget) -> int:
        """59 for a 95 per cent target: with fewer, even a perfect run proves nothing."""
        return math.ceil(math.log(self.chance) / math.log(target.share))


NORMAL_WEEK = NormalWeek()
