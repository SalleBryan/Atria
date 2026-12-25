"""The terms and privacy notice a patient agrees to, by version (FR-PRV-01).

The version is the one printed on the documents themselves, which are data in
web/src/i18n/locales/en/legal.json; a test holds the two together, so a record
of consent always names a text that can be read again. One number names both, so
a change to either moves the two together.
"""

from __future__ import annotations

TERMS_VERSION = "0.2"


def consent(granted_at: str) -> dict[str, str]:
    """What is kept about agreeing: which version, and when."""
    return {"kind": "TERMS", "version": TERMS_VERSION, "grantedAt": granted_at}


def consent_id() -> str:
    return f"terms-{TERMS_VERSION}"
