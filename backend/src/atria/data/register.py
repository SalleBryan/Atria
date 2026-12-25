"""The patient register: finding a patient by name, phone or patient number (FR-STF-06).

A register is what the front desk asks first, and the table has no index that
answers "whose name starts with Ngo" or "whose number is +2376...". Rather than
a new index, each patient has a handful of small entries in one partition per
tenant, TENANT#<t>#REG, with sort keys that begin with what is searched:

    NAME#<family given>#<profile>   and   NAME#<given family>#<profile>
    WORD#<one word of the name>#<profile>
    PHONE#<e164>#<profile>
    NUM#<patient number>#<profile>

so each search is a begins_with query or two, and an entry carries what a result
row shows. A person has several given and family names and the desk is told any
of them, in any order, so a name search asks for the longest word typed and
keeps those whose name has every other word as well. The names are folded (no
case, no accents) so "ngo" finds "Ngô".

Entries are written with the profile they describe, in the same transaction
where the profile is created (registration, and the desk's minimal record),
and replaced when the details change. tools/backfill_register.py adds them for
patients registered before the register existed.

A patient number is the hospital's own identifier, given once at creation from
a counter on the tenant: prefix, a dash, six digits.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from atria.data import keys
from atria.data.repository import Item, Repository

REG = "REG"
DEFAULT_PREFIX = "P"

# The most a search answers: a desk refines rather than scrolls.
MAX_RESULTS = 20


def fold(text: str) -> str:
    """Lower case, no accents, single spaces: how names are stored and searched."""
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]", " ", plain.lower())).strip()


def partition(tenant_id: str) -> str:
    return keys.register_entry(tenant_id, "", "", "").pk


def patient_number(prefix: str, n: int) -> str:
    return f"{prefix}-{n:06d}"


def entries(
    *,
    tenant_id: str,
    patient_profile_id: str,
    person_id: str,
    given_name: str,
    family_name: str,
    phone_e164: str | None,
    patient_number: str | None,
    date_of_birth: str | None = None,
) -> list[tuple[keys.Key, Item]]:
    """Every register entry for one patient, each carrying what a result row shows."""
    shown: Item = {
        "type": "REGISTER_ENTRY",
        "tenantId": tenant_id,
        "patientProfileId": patient_profile_id,
        "personId": person_id,
        "givenName": given_name,
        "familyName": family_name,
        "phoneE164": phone_e164,
        "patientNumber": patient_number,
        "dateOfBirth": date_of_birth,
    }
    found: list[tuple[str, str]] = []
    family_first = fold(f"{family_name} {given_name}")
    given_first = fold(f"{given_name} {family_name}")
    if family_first:
        found.append(("NAME", family_first))
    if given_first and given_first != family_first:
        found.append(("NAME", given_first))
    found += [("WORD", word) for word in sorted(set(given_first.split()))]
    if phone_e164:
        found.append(("PHONE", phone_e164))
    if patient_number:
        found.append(("NUM", patient_number.upper()))
    item = {k: v for k, v in shown.items() if v is not None}
    return [
        (keys.register_entry(tenant_id, kind, value, patient_profile_id), item)
        for kind, value in found
    ]


def search_prefix(query: str) -> str | None:
    """The sort key prefix a query means, or None when it is too short to mean anything."""
    raw = query.strip()
    digits = re.sub(r"[\s().-]", "", raw)
    if re.fullmatch(r"\+?\d{6,15}", digits):
        # A number: with its country code, or as a person would say it locally.
        return f"PHONE#{digits if digits.startswith('+') else '+' + digits}"
    if re.fullmatch(r"[A-Za-z]{1,4}-?\d{2,}", raw):
        letters, number = re.match(r"([A-Za-z]+)-?(\d+)", raw).groups()  # type: ignore[union-attr]
        return f"NUM#{letters.upper()}-{number}"
    folded = fold(raw)
    if len(folded) < 2:
        return None
    return f"NAME#{folded}"


def has_words(entry: Item, words: list[str]) -> bool:
    """Whether every word typed begins a word of this patient's name."""
    name = fold(f"{entry.get('givenName') or ''} {entry.get('familyName') or ''}").split()
    return all(any(part.startswith(word) for part in name) for word in words)


class Register:
    def __init__(self, repository: Repository) -> None:
        self._repo = repository

    def search(
        self,
        tenant_id: str,
        query: str,
        *,
        dial_code: str = "+237",
        limit: int | None = MAX_RESULTS,
    ) -> list[Item]:
        """Patients matching a name, phone or number, each once, at most `limit`."""
        prefix = search_prefix(query)
        if prefix is None:
            return []
        found = self._repo.query_partition(partition(tenant_id), sk_prefix=prefix)
        if prefix.startswith("NAME#"):
            # Those whose name begins with the words come first, then the rest.
            words = prefix.removeprefix("NAME#").split()
            found += [
                e
                for e in self._repo.query_partition(
                    partition(tenant_id), sk_prefix=f"WORD#{max(words, key=len)}"
                )
                if has_words(e, words)
            ]
        if (
            not found
            and prefix.startswith("PHONE#+")
            and not prefix.startswith(f"PHONE#{dial_code}")
        ):
            # "691 78 34 85" is a local number: try it with the country code.
            local = prefix.removeprefix("PHONE#+")
            found = self._repo.query_partition(
                partition(tenant_id), sk_prefix=f"PHONE#{dial_code}{local}"
            )
        seen: dict[str, Item] = {}
        for entry in found:
            if entry.get("tenantId") != tenant_id:
                continue
            seen.setdefault(str(entry["patientProfileId"]), entry)
            if limit is not None and len(seen) >= limit:
                break
        return list(seen.values())

    def everyone(self, tenant_id: str) -> list[Item]:
        """Every patient once, the most recently registered first.

        Read from the patient number entries, of which each patient holds
        exactly one, so the listing needs no second pass to remove repeats."""
        found = [
            e
            for e in self._repo.query_partition(partition(tenant_id), sk_prefix="NUM#")
            if e.get("tenantId") == tenant_id
        ]
        return list(reversed(found))

    def by_phone(self, tenant_id: str, phone_e164: str) -> list[Item]:
        return [
            e
            for e in self._repo.query_partition(
                partition(tenant_id), sk_prefix=f"PHONE#{phone_e164}#"
            )
            if e.get("tenantId") == tenant_id
        ]

    def by_name_and_birth(
        self, tenant_id: str, given_name: str, family_name: str, date_of_birth: str
    ) -> list[Item]:
        """Patients of the same name born the same day: most likely the same person.

        The names are compared as a set of words, since which of them is the
        family name is written down differently from one visit to the next."""
        wanted = sorted(fold(f"{given_name} {family_name}").split())
        if not wanted:
            return []
        return [
            e
            for e in self.search(tenant_id, " ".join(wanted), limit=None)
            if e.get("dateOfBirth") == date_of_birth
            and sorted(fold(f"{e.get('givenName')} {e.get('familyName')}").split()) == wanted
        ]

    def next_number(self, tenant_id: str, prefix: str = DEFAULT_PREFIX) -> str:
        return patient_number(
            prefix, self._repo.increment(keys.counter(tenant_id, "patientNumber"), "value")
        )

    def replace(
        self, tenant_id: str, patient_profile_id: str, new: list[tuple[keys.Key, Item]]
    ) -> None:
        """Put a patient's entries as they are now, dropping ones that no longer apply."""
        current = [
            e
            for e in self._repo.query_partition(partition(tenant_id))
            if e.get("patientProfileId") == patient_profile_id
        ]
        keep = {key.sk for key, _ in new}
        for key, item in new:
            self._repo.put(key, item)
        for entry in current:
            if entry["sk"] not in keep:
                self._repo.delete(keys.Key(str(entry["pk"]), str(entry["sk"])))

    def entries_of(self, tenant_id: str, patient_profile_id: str) -> list[Item]:
        return [
            e
            for e in self._repo.query_partition(partition(tenant_id))
            if e.get("patientProfileId") == patient_profile_id
        ]

    def mark_deletion(self, tenant_id: str, patient_profile_id: str, purge_at: str | None) -> None:
        """Flag a patient's entries as deleted until purge_at, or clear the flag (2026-09-29).

        The desk's search leaves flagged entries out; the administrator sees
        them, so a deletion can be restored within its 30 days.
        """
        for entry in self.entries_of(tenant_id, patient_profile_id):
            key = keys.Key(str(entry["pk"]), str(entry["sk"]))
            if purge_at:
                self._repo.put(key, {**entry, "deletionPurgeAt": purge_at})
            else:
                self._repo.put(key, {k: v for k, v in entry.items() if k != "deletionPurgeAt"})

    def remove(self, tenant_id: str, patient_profile_id: str) -> None:
        for entry in self.entries_of(tenant_id, patient_profile_id):
            self._repo.delete(keys.Key(str(entry["pk"]), str(entry["sk"])))


def view(entry: dict[str, Any]) -> dict[str, Any]:
    """A search result: who, and enough to tell two people of one name apart."""
    return {
        "patientProfileId": entry.get("patientProfileId"),
        "givenName": entry.get("givenName"),
        "familyName": entry.get("familyName"),
        "phoneE164": entry.get("phoneE164"),
        "patientNumber": entry.get("patientNumber"),
        "dateOfBirth": entry.get("dateOfBirth"),
        "deletionPurgeAt": entry.get("deletionPurgeAt"),
    }
