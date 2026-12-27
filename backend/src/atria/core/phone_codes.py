"""Confirming a mobile number with a code sent to it (FR-ACC-15, ADR 0043).

One request sends one text. What a stranger with an account could make the
hospital pay is bounded three ways, each a setting: codes to one number in a
day, codes the hospital sends in a day, and how soon another may be asked for.
The codes have an allowance of their own, so that nobody can use up the money
that pays for reminders by asking for codes.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from dataclasses import dataclass
from typing import Any

from atria.core import notices, sms

DIGITS = 6
# A code of six digits is guessed one time in a hundred thousand and more
# in this many tries, and then it is no code at all.
TRIES = 5

TEXT = {
    "fr": "Atria: votre code est {code}. Il est valable {minutes} minutes. "
    "Ne le donnez a personne, meme a l'hopital.",
    "en": "Atria: your code is {code}. It works for {minutes} minutes. "
    "Give it to nobody, not even the hospital.",
    "pcm": "Atria: ya code na {code}. E go work for {minutes} minutes. "
    "No give am to anybody, even hospital.",
}


@dataclass(frozen=True)
class Limits:
    minutes: int
    wait_seconds: int
    per_number: int
    per_day: int


# Each setting: its field on the tenant, its default, and the least and most it takes.
SETTINGS: dict[str, tuple[str, int, int, int]] = {
    "minutes": ("phoneCodeMinutes", 10, 3, 30),
    "wait_seconds": ("phoneCodeWaitSeconds", 60, 30, 600),
    "per_number": ("phoneCodesPerNumber", 3, 1, 10),
    "per_day": ("phoneCodesPerDay", 20, 0, 1000),
}

FIELDS = tuple(field for field, *_bounds in SETTINGS.values())


def limits(tenant: dict[str, Any]) -> Limits:
    """The hospital's own limits. None per day is off: no code is sent at all."""

    def value(name: str) -> int:
        field, default, _low, _high = SETTINGS[name]
        held = tenant.get(field)
        return default if held is None else int(str(held))

    return Limits(**{name: value(name) for name in SETTINGS})


def new_code() -> str:
    return f"{secrets.randbelow(10**DIGITS):0{DIGITS}d}"


def read_code(raw: object) -> str | None:
    """Six digits, however they were typed, or None."""
    code = re.sub(r"[\s-]", "", str(raw or ""))
    return code if re.fullmatch(rf"[0-9]{{{DIGITS}}}", code) else None


def sealed(code: str, *, person_id: str, phone: str, salt: str) -> str:
    """What is kept in place of the code. It holds for this person and number only."""
    said = f"{person_id}|{phone}|{code}".encode()
    return hmac.new(salt.encode(), said, hashlib.sha256).hexdigest()


def matches(code: str, held: str, *, person_id: str, phone: str, salt: str) -> bool:
    return hmac.compare_digest(sealed(code, person_id=person_id, phone=phone, salt=salt), held)


def text(code: str, *, minutes: int, language: object) -> str:
    chosen = notices.language_for(language)
    return sms.plain_letters(TEXT[chosen].format(code=code, minutes=minutes))


def masked(phone: str) -> str:
    """Enough of a number for its owner to know it: +237 ... 34 85."""
    return f"{phone[:4]} ... {phone[-4:-2]} {phone[-2:]}"
