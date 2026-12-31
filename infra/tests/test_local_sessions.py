"""The hours tools/local_api.py gives the made-up queue, whatever the time of day."""

from __future__ import annotations

import importlib.util
import pathlib
from collections.abc import Callable

import pytest

TOOL = pathlib.Path(__file__).parents[2] / "tools" / "local_sessions.py"


@pytest.fixture(scope="module")
def sessions_at() -> Callable[[int], tuple[tuple[str, str], ...]]:
    spec = importlib.util.spec_from_file_location("local_sessions", TOOL)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    hours: Callable[[int], tuple[tuple[str, str], ...]] = module.sessions_at
    return hours


def minutes(time: str) -> int:
    hour, minute = time.split(":")
    return int(hour) * 60 + int(minute)


@pytest.mark.parametrize("hour", range(24))
def test_a_session_runs_through_the_hour_and_none_is_too_long(
    sessions_at: Callable[[int], tuple[tuple[str, str], ...]], hour: int
) -> None:
    hours = [(minutes(start), minutes(end)) for start, end in sessions_at(hour)]
    assert all(0 < end - start <= 12 * 60 for start, end in hours)
    assert all(first[1] <= second[0] for first, second in zip(hours, hours[1:], strict=False))
    last = min(hour * 60 + 59, minutes("23:44"))
    assert any(start <= hour * 60 and last < end for start, end in hours)


@pytest.mark.parametrize("hour", range(24))
def test_no_session_gives_way_within_the_hour_ahead(
    sessions_at: Callable[[int], tuple[tuple[str, str], ...]], hour: int
) -> None:
    change = minutes(sessions_at(hour)[0][1])
    assert not hour * 60 <= change <= (hour + 1) * 60
