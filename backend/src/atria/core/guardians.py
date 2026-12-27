"""Who looks after a child's care, and until when (FR-ACC-16, FR-PRV-02, ADR 0039).

A child is a person and a patient like anybody else. What is different is that
somebody of age, their guardian, books for them and hears about their visits.
The guardian is named on the child's patient profile, which is the one place
that decides it; the guardian's own person record only lists their children so
that the list can be read at once.

It ends by itself on the day the child comes of age, which the region pack
says. Nothing has to run that day: every use of the link asks the date first.
"""

from __future__ import annotations

import datetime as dt
import re
import secrets
from typing import Any

from atria.core.errors import Conflict, Forbidden, Invalid

# What somebody agrees to when their details are kept (Law 2024/017, section 9).
PURPOSES = ("BOOKING", "REMINDERS")
RELATIONS = ("PARENT", "GUARDIAN", "RELATIVE")
"""Mother or father, a guardian named by a court or by the family, another relative."""

# How many children one account may look after, unless the hospital says otherwise.
DEFAULT_CHILDREN = 10
MOST_CHILDREN = 30

# How long a code to join a guardian works, and the letters it is made of:
# none that is easily taken for another when read out.
CODE_LIFE = dt.timedelta(hours=24)
CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
CODE_LENGTH = 8

NAME = re.compile(r"^[^\d@#<>]{1,60}$")


def age_of_majority(pack: dict[str, Any]) -> int:
    return int(pack["ageOfMajority"])


def born_on(raw: object, *, today: dt.date) -> dt.date:
    try:
        born = dt.date.fromisoformat(str(raw or ""))
    except ValueError as exc:
        raise Invalid("dateOfBirth must be a date, YYYY-MM-DD") from exc
    if born > today or born.year < 1900:
        raise Invalid("that date of birth is not possible")
    return born


def comes_of_age(born: dt.date, pack: dict[str, Any]) -> dt.date:
    """The day somebody comes of age. Born on 29 February, it is 1 March."""
    year = born.year + age_of_majority(pack)
    try:
        return born.replace(year=year)
    except ValueError:
        return dt.date(year, 3, 1)


def is_minor(date_of_birth: object, pack: dict[str, Any], *, today: dt.date) -> bool:
    """Whether somebody is under age today. With no date of birth on record, no."""
    if not date_of_birth:
        return False
    try:
        born = dt.date.fromisoformat(str(date_of_birth))
    except ValueError:
        return False
    return today < comes_of_age(born, pack)


def guardian_of(
    profile: dict[str, Any], person: dict[str, Any], pack: dict[str, Any], *, today: dt.date
) -> str | None:
    """The person who looks after this patient today, or None once they are of age."""
    guardian = profile.get("guardianPersonId")
    if not guardian:
        return None
    born = person.get("dateOfBirth")
    # Linked, and the birthday since lost: a child until somebody says otherwise.
    if born and not is_minor(born, pack, today=today):
        return None
    return str(guardian)


def require_guardian(
    profile: dict[str, Any], person: dict[str, Any], pack: dict[str, Any], *, today: dt.date
) -> None:
    """Refuse a booking by somebody under age whom no guardian is linked to (FR-ACC-16)."""
    if is_minor(person.get("dateOfBirth"), pack, today=today) and not profile.get(
        "guardianPersonId"
    ):
        raise Conflict(
            "somebody under age books once a parent or guardian is linked to their account",
            detail={"rule": "GUARDIAN_REQUIRED", "ageOfMajority": age_of_majority(pack)},
        )


def require_of_age(person: dict[str, Any], pack: dict[str, Any], *, today: dt.date) -> None:
    """Refuse a guardian who is a child, or whose own age is not on record."""
    if not person.get("dateOfBirth"):
        raise Conflict(
            "a guardian's own date of birth is needed first",
            detail={"rule": "GUARDIAN_AGE_UNKNOWN"},
        )
    if is_minor(person["dateOfBirth"], pack, today=today):
        raise Forbidden("a guardian has to be of age", detail={"rule": "GUARDIAN_UNDER_AGE"})


def relation(raw: object) -> str:
    value = str(raw or "").upper()
    if value not in RELATIONS:
        raise Invalid("relation must be one of these", detail={"allowed": list(RELATIONS)})
    return value


def require_consent(body: dict[str, Any]) -> None:
    if body.get("consent") is not True:
        raise Invalid("a guardian's consent is needed: set consent to true")


def name(raw: object, field: str) -> str:
    value = " ".join(str(raw or "").split())
    if not NAME.match(value):
        raise Invalid(f"{field} must be a name, without digits")
    return value


def most_children(tenant: dict[str, Any]) -> int:
    value = tenant.get("childrenPerGuardian")
    return DEFAULT_CHILDREN if value is None else int(str(value))


def new_code() -> str:
    return "".join(secrets.choice(CODE_LETTERS) for _ in range(CODE_LENGTH))


def read_code(raw: object) -> str:
    """A code as somebody typed it: any case, with or without spaces and dashes."""
    code = re.sub(r"[\s-]", "", str(raw or "")).upper()
    if len(code) != CODE_LENGTH or any(c not in CODE_LETTERS for c in code):
        raise Invalid("that is not a code Atria gives out", detail={"rule": "CODE_WRONG"})
    return code
