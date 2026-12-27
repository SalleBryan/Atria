"""The short privacy notice a colleague reads aloud at the desk (FR-PRV-01, ADR 0044).

Somebody registered at the desk never sees the sign-up form, so they are told
the same things out loud and asked. The words are data, in
web/src/i18n/locales/<language>/deskNotice.json; a test holds their version to
the one here, so an answer always names words that can be read again. Every
version ever read stays in the list, the newest first.
"""

from __future__ import annotations

from typing import Any

from atria.core.errors import Invalid
from atria.core.guardians import PURPOSES

VERSIONS = ("0.1",)
AGREED, REFUSED = "AGREED", "REFUSED"
ANSWERS = (AGREED, REFUSED)
PATIENT, GUARDIAN = "PATIENT", "GUARDIAN"
METHOD = "DESK_SPOKEN"


def answer_given(raw: object, languages: list[str]) -> dict[str, str]:
    """What the desk sent: the answer, the words' version and the language read in."""
    given: dict[str, Any] = raw if isinstance(raw, dict) else {}
    if given.get("answer") not in ANSWERS:
        raise Invalid("answer must be one of these", detail={"allowed": list(ANSWERS)})
    if given.get("version") not in VERSIONS:
        raise Invalid("no such version of the notice", detail={"allowed": list(VERSIONS)})
    if given.get("language") not in languages:
        raise Invalid("the notice is not read in that language", detail={"allowed": languages})
    return {field: str(given[field]) for field in ("answer", "version", "language")}


def standing(given: dict[str, str], *, answered_by: str, asked_by: str, at: str) -> dict[str, str]:
    """The answer as the person's record keeps it: whose it is, who read it out and when."""
    return {**given, "answeredBy": answered_by, "askedByPersonId": asked_by, "at": at}


def consents(kept: dict[str, str], person_id: str) -> list[dict[str, str]]:
    """The consent records behind a yes, one for each thing agreed to. A no has none."""
    if kept["answer"] != AGREED:
        return []
    return [
        {
            "type": "CONSENT_RECORD",
            "consentRecordId": f"desk-{purpose.lower()}",
            "subjectPersonId": person_id,
            # A parent's name is on the record once they are linked (ADR 0039).
            **({"grantedByPersonId": person_id} if kept["answeredBy"] == PATIENT else {}),
            "answeredBy": kept["answeredBy"],
            "purpose": purpose,
            "basis": "CONSENT",
            "method": METHOD,
            "noticeVersion": kept["version"],
            "language": kept["language"],
            "askedByPersonId": kept["askedByPersonId"],
            "grantedAt": kept["at"],
        }
        for purpose in PURPOSES
    ]


def where_it_stands(profile: dict[str, Any], person: dict[str, Any]) -> dict[str, Any] | None:
    """What this patient, or whoever looks after them, last said; None if never asked.

    An account agreed in writing when it was made, and a guardian agreed when
    they were linked. Either says more than an answer at the desk before it.
    """
    if person.get("termsAcceptedAt"):
        return {"answer": AGREED, "how": "ONLINE", "at": person["termsAcceptedAt"]}
    held = person.get("privacyNotice") or None
    since = profile.get("guardianSince") if profile.get("guardianPersonId") else None
    if since and (not held or str(since) >= str(held["at"])):
        return {"answer": AGREED, "how": GUARDIAN, "at": since}
    if not held:
        return None
    return {"how": "DESK", **{k: held.get(k) for k in ("answer", "at", "language", "answeredBy")}}
