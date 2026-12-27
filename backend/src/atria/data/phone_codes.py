"""One code at a time per person, and what was asked for in a day (ADR 0043).

A code is kept only as a keyed hash. The day's counters are kept by a hash of
the number, for two days, so that they are no list of numbers.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import secrets
from typing import Any

from atria.core import phone_codes as rules
from atria.core.errors import Conflict, Invalid, TooManyRequests
from atria.data import keys
from atria.data.repository import Item, Repository

COUNTS_LIVE = dt.timedelta(days=2)


def right_now() -> dt.datetime:
    return dt.datetime.now(tz=dt.UTC)


def instant(at: dt.datetime) -> str:
    return at.astimezone(dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


class PhoneCodes:
    def __init__(self, repository: Repository, *, clock: Any = None) -> None:
        self._repo = repository
        self.clock = clock or (lambda: right_now())

    def held(self, person_id: str) -> Item | None:
        """The code this person has not used yet, unless its time is over."""
        found = self._repo.get(keys.phone_code(person_id), consistent=True)
        if not found or int(found["expiresAt"]) <= int(self.clock().timestamp()):
            return None
        return found

    def make(
        self,
        *,
        tenant_id: str,
        person_id: str,
        phone: str,
        replaces: str | None,
        day: str,
        limits: rules.Limits,
    ) -> tuple[str, Item]:
        """Count a new code against the day, and keep it in place of the last one."""
        now = self.clock()
        before = self.held(person_id)
        if before:
            again = dt.datetime.fromisoformat(
                str(before["sentAt"]).replace("Z", "+00:00")
            ) + dt.timedelta(seconds=limits.wait_seconds)
            if now < again:
                raise TooManyRequests(
                    "a code has just been sent; wait for it",
                    detail={"rule": "CODE_JUST_SENT", "nextAt": instant(again)},
                )
        self._count(tenant_id, person_id, phone, day, limits)
        code, salt = rules.new_code(), secrets.token_hex(16)
        until = now + dt.timedelta(minutes=limits.minutes)
        item: Item = {
            "type": "PHONE_CODE",
            "personId": person_id,
            "phoneE164": phone,
            # What the record held when it was asked for: a number changed
            # since then is not changed back by an older code.
            "replaces": replaces,
            "salt": salt,
            "sealed": rules.sealed(code, person_id=person_id, phone=phone, salt=salt),
            "tries": 0,
            "sentAt": instant(now),
            "until": instant(until),
            "nextAt": instant(now + dt.timedelta(seconds=limits.wait_seconds)),
            "expiresAt": int(until.timestamp()),
        }
        self._repo.put(keys.phone_code(person_id), item)
        return code, item

    def _count(
        self, tenant_id: str, person_id: str, phone: str, day: str, limits: rules.Limits
    ) -> None:
        """One more for the number, for the person, and for the hospital, or none of them.

        The person is counted beside the number: one account asking for codes to
        number after number is the one way a stranger could spend the whole day's.
        """
        number = hashlib.sha256(phone.encode()).hexdigest()[:24]
        spent: list[keys.Key] = []
        for who, most, rule, words in (
            (f"NUM#{number}", limits.per_number, "TOO_MANY_FOR_NUMBER", "number"),
            (f"PERSON#{person_id}", limits.per_number, "TOO_MANY_FOR_NUMBER", "account"),
            ("ALL", limits.per_day, "TOO_MANY_TODAY", "hospital"),
        ):
            key = keys.phone_code_count(tenant_id, day, who)
            if not self._repo.spend(
                key,
                "sent",
                1,
                limit=most,
                item={
                    "type": "PHONE_CODE_COUNT",
                    "tenantId": tenant_id,
                    "expiresAt": int((self.clock() + COUNTS_LIVE).timestamp()),
                },
            ):
                for other in spent:
                    self._repo.give_back(other, "sent", 1)
                raise TooManyRequests(
                    f"no more codes for this {words} today", detail={"rule": rule}
                )
            spent.append(key)

    def forget(self, *, tenant_id: str, person_id: str, phone: str, day: str) -> None:
        """The gateway did not take the text: it cost nothing, and the code reaches nobody."""
        number = hashlib.sha256(phone.encode()).hexdigest()[:24]
        for who in (f"NUM#{number}", f"PERSON#{person_id}", "ALL"):
            self._repo.give_back(keys.phone_code_count(tenant_id, day, who), "sent", 1)
        self._repo.delete(keys.phone_code(person_id))

    def check(self, *, person_id: str, current: str | None, code: object) -> str:
        """The number this code was sent to. Right or wrong, it was one try."""
        typed = rules.read_code(code)
        if typed is None:
            raise Invalid(
                f"the code is {rules.DIGITS} digits", detail={"rule": "CODE_WRONG", "left": None}
            )
        found = self.held(person_id)
        if not found or found.get("replaces") != current:
            raise Conflict("ask for a new code", detail={"rule": "CODE_OVER"})
        phone = str(found["phoneE164"])
        if not self._repo.spend(
            keys.phone_code(person_id),
            "tries",
            1,
            limit=rules.TRIES,
            item={"type": "PHONE_CODE", "expiresAt": found["expiresAt"]},
        ):
            raise Conflict("ask for a new code", detail={"rule": "CODE_OVER"})
        if not rules.matches(
            typed, str(found["sealed"]), person_id=person_id, phone=phone, salt=str(found["salt"])
        ):
            left = rules.TRIES - int(found.get("tries") or 0) - 1
            if left <= 0:
                self._repo.delete(keys.phone_code(person_id))
                raise Conflict("ask for a new code", detail={"rule": "CODE_OVER"})
            raise Invalid("that is not the code", detail={"rule": "CODE_WRONG", "left": left})
        self._repo.delete(keys.phone_code(person_id))
        return phone
