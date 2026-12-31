"""The hospitals on this deployment of Atria (ADR 0049).

Every record belongs to one hospital and its key starts with that hospital's
identifier, so nothing here is needed to keep them apart. This is for the few
things that stand outside any one of them: work done on a clock, which has to
visit each hospital in turn, and a new patient, who has to be put in one.

A hospital is listed through DirectoryIndex in a partition of its own. There
are few of them, so finding one by its join code reads the list.

A join code lets a patient sign up with a hospital other than the one this
deployment is for. It is not a secret worth a password's care: it gives its
holder what any patient may see of that hospital, and nothing else.
"""

from __future__ import annotations

import secrets

from atria.data.repository import Item, Repository

DIRECTORY_INDEX = "DirectoryIndex"
LISTED = "TENANTS"

# Read aloud and typed on a phone: no letter or digit that looks like another.
ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
CODE_LENGTH = 8


def listing(tenant_id: str) -> dict[str, str]:
    """The attributes that put a hospital in the list."""
    return {"directoryKey": LISTED, "directorySort": tenant_id}


def new_join_code() -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(CODE_LENGTH))


def tidy(code: object) -> str:
    """A join code as it is stored, however it was typed: "k7xq-m2pa" is K7XQM2PA."""
    return "".join(c for c in str(code or "").upper() if c.isalnum())[: CODE_LENGTH * 2]


class Hospitals:
    def __init__(self, repository: Repository) -> None:
        self._repo = repository

    def all(self) -> list[Item]:
        return self._repo.query_index(DIRECTORY_INDEX, "directoryKey", LISTED)

    def joined_with(self, code: object) -> Item | None:
        """The hospital a code joins, while that hospital is open."""
        wanted = tidy(code)
        if len(wanted) != CODE_LENGTH:
            return None
        return next(
            (
                hospital
                for hospital in self.all()
                if hospital.get("joinCode") == wanted and hospital.get("status") == "ACTIVE"
            ),
            None,
        )
