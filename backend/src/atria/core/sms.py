"""What a text costs, and how much a hospital may spend on texts in a day.

Pure arithmetic. A text is billed per segment, so the cost of one is its
segments times the provider's price, and the day's budget is the tenant's
setting with a constant behind it (ADR 0024).
"""

from __future__ import annotations

import re
import unicodedata

SNS = "sns"
SMSPRO = "smspro"
PROVIDERS = (SNS, SMSPRO)

# What one segment is counted as against the daily budget, in XAF. SNS is what
# AWS billed for Cameroon (0.28821 USD, September and October 2026, at 600 XAF
# to the dollar). SMSPRO is its dearest published tier (2026-12), so a bigger
# top-up only ever spends less than is counted.
PRICE_XAF = {SNS: 173, SMSPRO: 13}

# The day's budget where the tenant has set none.
DEFAULT_DAILY_CAP_XAF = 5_000
MIN_DAILY_CAP_XAF = 500
MAX_DAILY_CAP_XAF = 1_000_000

# How long a pushed queue notice waits to be opened before it is texted. 0
# texts at once, beside the push.
DEFAULT_PUSH_WAIT_MINUTES = 3
MAX_PUSH_WAIT_MINUTES = 15

# The GSM 03.38 alphabet. One character outside it moves the whole message to
# UCS-2, where a segment holds 70 characters and not 160.
_GSM = frozenset(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?"
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"
)
_GSM_EXTENDED = frozenset("^{}\\[~]|€")

# The mobile ranges SMSPRO carries: MTN 67, 650 to 654 and 680 to 684, Orange
# 69, 655 to 659 and 685 to 689. Camtel, Nexttel and foreign numbers are not.
_SMSPRO_NUMBERS = re.compile(r"\+237(?:67|69|65|68)\d{7}")


# What a letter outside the alphabet becomes where taking its accent off is not
# enough: the quotes, dashes and joined letters a phone or Word types by itself.
_PLAIN = {
    "\u2018": "'",
    "\u2019": "'",
    "\u201c": '"',
    "\u201d": '"',
    "\u2013": "-",
    "\u2014": "-",
    "\u2026": "...",
    "\u00a0": " ",
    "\u202f": " ",
    "\u0153": "oe",
    "\u0152": "OE",
    "\u00ab": '"',
    "\u00bb": '"',
}


def plain_letters(text: str) -> str:
    """The text in the SMS alphabet, as far as its letters have a plain form.

    One circumflex in a hospital's name makes every text three segments long, so
    "H\u00f4pital" is sent as "Hopital". The accents the alphabet has are kept.
    """
    said = []
    for letter in text:
        if letter in _GSM or letter in _GSM_EXTENDED:
            said.append(letter)
            continue
        if letter in _PLAIN:
            said.append(_PLAIN[letter])
            continue
        bare = "".join(c for c in unicodedata.normalize("NFKD", letter) if c in _GSM)
        said.append(bare or letter)
    return "".join(said)


def segments(text: str) -> int:
    """How many segments a text is billed as."""
    if all(c in _GSM or c in _GSM_EXTENDED for c in text):
        length = sum(2 if c in _GSM_EXTENDED else 1 for c in text)
        single, joined = 160, 153
    else:
        length = len(text.encode("utf-16-be")) // 2
        single, joined = 70, 67
    return 1 if length <= single else -(-length // joined)


def cost_xaf(text: str, provider: str) -> int:
    return segments(text) * PRICE_XAF[provider]


def provider_for(phone: str, chosen: str) -> str:
    """The provider for one number: the deployment's, or SNS where it does not reach."""
    if chosen == SMSPRO and not _SMSPRO_NUMBERS.fullmatch(phone):
        return SNS
    return chosen


def daily_cap(tenant: dict[str, object]) -> int:
    return _setting(tenant, "smsDailyCapXaf", DEFAULT_DAILY_CAP_XAF)


def push_wait_minutes(tenant: dict[str, object]) -> int:
    return _setting(tenant, "smsAfterPushMinutes", DEFAULT_PUSH_WAIT_MINUTES)


def _setting(tenant: dict[str, object], name: str, default: int) -> int:
    value = tenant.get(name)
    return default if value is None else int(str(value))
