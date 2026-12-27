"""What a patient may say about a visit, and what each reader may see of it (ADR 0041).

Three scores, whether they would come back, a comment, and a mark for a concern
about safety or conduct. A rating never reaches a price or a patient-facing
list of doctors (ADR 0011): nothing here is read by either.

Pure rules. The service reads and writes (services/booking/feedback.py).
"""

from __future__ import annotations

import datetime as dt
import hashlib
from collections.abc import Iterable
from typing import Any

from atria.core.errors import Conflict, Invalid

SCORES = ("waitingScore", "clarityScore", "respectScore")
LOWEST, HIGHEST = 1, 5
COMMENT_LENGTH = 1000

# Each setting: its field, its default, and the least and most it takes.
SETTINGS: tuple[tuple[str, int, int, int], ...] = (
    ("feedbackWindowDays", 14, 3, 60),
    # Fewer answers than this and there is no average, for anybody: a mean of
    # two says nothing about a doctor, and tells them who the two were.
    ("feedbackLeastAnswers", 5, 3, 50),
)
FIELDS = tuple(field for field, *_bounds in SETTINGS)


# Only a visit the patient was seen at is spoken of.
SEEN = "COMPLETED"


def setting(tenant: dict[str, Any], name: str) -> int:
    default = next(d for field, d, _low, _high in SETTINGS if field == name)
    held = tenant.get(name)
    return default if held is None else int(str(held))


def _at(value: object) -> dt.datetime:
    return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))


def window(visit: dict[str, Any], tenant: dict[str, Any]) -> tuple[dt.datetime, dt.datetime] | None:
    """From when to when this visit can be spoken of, or None if it cannot (FR-DIR-09).

    Only a visit the patient was seen at. It opens at the scheduled end, or when
    the consultation closed if that was later.
    """
    if not tenant.get("qualityProgrammeEnabled") or visit.get("state") != SEEN:
        return None
    opens = max(_at(visit[name]) for name in ("endAt", "completedAt") if visit.get(name))
    return opens, opens + dt.timedelta(days=setting(tenant, "feedbackWindowDays"))


def open_until(visit: dict[str, Any], tenant: dict[str, Any], *, now: dt.datetime) -> str | None:
    """Until when the patient may still answer, or None: too early, too late, or answered."""
    span = window(visit, tenant)
    if span is None or visit.get("feedbackAt") or not span[0] <= now < span[1]:
        return None
    return span[1].astimezone(dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def require_open(visit: dict[str, Any], tenant: dict[str, Any], *, now: dt.datetime) -> None:
    if visit.get("feedbackAt"):
        raise Conflict("you have already answered for this visit", detail={"rule": "ANSWERED"})
    span = window(visit, tenant)
    if span is None:
        raise Conflict("this visit asks for no answer", detail={"rule": "NOT_ASKED"})
    if now < span[0]:
        raise Conflict("the visit is not over yet", detail={"rule": "TOO_EARLY"})
    if now >= span[1]:
        raise Conflict("the time to answer is over", detail={"rule": "TOO_LATE"})


def answers(body: dict[str, Any]) -> dict[str, Any]:
    """The answers of a request, checked."""
    out: dict[str, Any] = {}
    for name in SCORES:
        value = body.get(name)
        if isinstance(value, bool) or not isinstance(value, int) or not LOWEST <= value <= HIGHEST:
            raise Invalid(f"{name} must be from {LOWEST} to {HIGHEST}", detail={"field": name})
        out[name] = value
    for name in ("wouldReturn", "flagged"):
        value = body.get(name, False if name == "flagged" else None)
        if not isinstance(value, bool):
            raise Invalid(f"{name} must be true or false", detail={"field": name})
        out[name] = value
    comment = str(body.get("comment") or "").strip()
    if len(comment) > COMMENT_LENGTH:
        raise Invalid(
            f"a comment has at most {COMMENT_LENGTH} characters", detail={"field": "comment"}
        )
    if out["flagged"] and not comment:
        # Nobody can look into a concern that does not say what happened.
        raise Invalid("say what happened", detail={"field": "comment"})
    out["comment"] = comment
    return out


def figures(rows: Iterable[dict[str, Any]], *, least: int) -> dict[str, Any]:
    """How many answered, and once they are enough, the averages and who would come back."""
    held = list(rows)
    enough = len(held) >= least
    said: dict[str, Any] = {"answers": len(held), "enough": enough}
    for name in SCORES:
        said[name] = round(sum(int(r[name]) for r in held) / len(held), 1) if enough else None
    said["wouldReturnPercent"] = (
        round(100 * sum(bool(r["wouldReturn"]) for r in held) / len(held)) if enough else None
    )
    return said


def comments(rows: Iterable[dict[str, Any]]) -> list[str]:
    """The words alone, in an order that says nothing of when or who.

    A concern is left out: it is for the unit's manager and the administrator,
    and the person it is about does not read it here.
    """
    said = [str(r["comment"]) for r in rows if r.get("comment") and not r.get("flagged")]
    return sorted(said, key=lambda text: hashlib.sha256(text.encode()).hexdigest())
