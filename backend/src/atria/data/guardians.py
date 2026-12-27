"""The link between a child and their guardian (FR-ACC-16, ADR 0039).

`guardianPersonId` on the child's patient profile decides. The guardian's own
person record keeps the list of their children's profiles, so that the list is
read at once; the two are written in one transaction.
"""

from __future__ import annotations

import datetime as dt
import uuid
from typing import Any
from zoneinfo import ZoneInfo

from atria_spec import region_packs

from atria.core import guardians as rules
from atria.core.errors import Conflict, Forbidden, NotFound
from atria.data import keys, register
from atria.data.people import (
    People,
    new_id,
    patient_profile_item,
    patient_profile_summary,
    person_item,
)
from atria.data.repository import Item, Repository

# What a guardian agrees to on a child's behalf. The answers a visit asks for
# have a consent of their own, given each time (services/booking/care.py).
PURPOSES = ("BOOKING", "REMINDERS")


def right_now() -> dt.datetime:
    return dt.datetime.now(tz=dt.UTC)


class Guardians:
    def __init__(self, repository: Repository, *, clock: Any = None) -> None:
        self._repo = repository
        self._clock = self.clock = clock or (lambda: right_now())

    # ----------------------------------------------------------------- the date
    def pack(self, tenant_id: str) -> dict[str, Any]:
        tenant = self._repo.get(keys.tenant(tenant_id)) or {}
        return region_packs.region_pack(str(tenant.get("regionPackCode") or "CM"))

    def today(self, pack: dict[str, Any]) -> dt.date:
        now: dt.datetime = self._clock()
        return now.astimezone(ZoneInfo(str(pack["timezone"]))).date()

    def stamp(self) -> str:
        now: dt.datetime = self._clock()
        return now.astimezone(dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")

    # ------------------------------------------------------------------- reads
    def guardian_of(self, tenant_id: str, profile: Item, person: Item) -> str | None:
        """Who looks after this patient today, or None for somebody of age."""
        if not profile.get("guardianPersonId"):
            return None
        pack = self.pack(tenant_id)
        return rules.guardian_of(profile, person, pack, today=self.today(pack))

    def child(
        self, tenant_id: str, guardian_person_id: str, patient_profile_id: str
    ) -> tuple[Item, Item]:
        """A child this person looks after today, or a refusal that says no more than that."""
        refused = Forbidden(
            "you do not look after that patient", detail={"rule": "NOT_THEIR_GUARDIAN"}
        )
        profile = self._repo.get(
            keys.patient_profile(tenant_id, patient_profile_id), consistent=True
        )
        if not profile or profile.get("guardianPersonId") != guardian_person_id:
            raise refused
        person = self._repo.get(keys.person(str(profile["personId"]))) or {}
        if person.get("deletion") or person.get("erasedAt"):
            raise refused
        if self.guardian_of(tenant_id, profile, person) is None:
            raise Forbidden(
                "they are of age now, and look after their own visits",
                detail={"rule": "OF_AGE"},
            )
        return profile, person

    def children(self, tenant_id: str, guardian: Item) -> list[tuple[Item, Item]]:
        """Each child on a guardian's list whose profile still names them, grown up or not."""
        wanted = [str(c) for c in guardian.get("children") or []]
        profiles = self._repo.get_many([keys.patient_profile(tenant_id, c) for c in wanted])
        theirs = [p for p in profiles.values() if p.get("guardianPersonId") == guardian["personId"]]
        people = self._repo.get_many([keys.person(str(p["personId"])) for p in theirs])
        found = []
        for profile in theirs:
            key = keys.person(str(profile["personId"]))
            person = people.get((key.pk, key.sk))
            if person and not person.get("deletion") and not person.get("erasedAt"):
                found.append((profile, person))
        return sorted(found, key=lambda pair: str(pair[1].get("dateOfBirth") or ""))

    # ------------------------------------------------------------------ writes
    def _consents(
        self, *, child_id: str, guardian_id: str, relation: str, method: str, at: str
    ) -> list[tuple[keys.Key, Item]]:
        """Who gave it, for whom, for what, when and how (FR-ACC-16)."""
        made = []
        for purpose in PURPOSES:
            record_id = f"cr-{uuid.uuid4().hex[:16]}"
            made.append(
                (
                    keys.consent_record(child_id, at, record_id),
                    {
                        "type": "CONSENT_RECORD",
                        "consentRecordId": record_id,
                        "subjectPersonId": child_id,
                        "grantedByPersonId": guardian_id,
                        "relation": relation,
                        "purpose": purpose,
                        "basis": "CONSENT",
                        "method": method,
                        "grantedAt": at,
                    },
                )
            )
        return made

    def _room(self, tenant_id: str, guardian: Item) -> None:
        tenant = self._repo.get(keys.tenant(tenant_id)) or {}
        most = rules.most_children(tenant)
        if len(guardian.get("children") or []) >= most:
            raise Conflict(
                "that is as many children as one account may look after",
                detail={"rule": "TOO_MANY_CHILDREN", "most": most},
            )

    def register_child(
        self,
        *,
        tenant_id: str,
        guardian: Item,
        given_name: str,
        family_name: str,
        date_of_birth: str,
        relation: str,
    ) -> tuple[Item, Item]:
        """A new patient with no sign-in of their own, looked after by this person."""
        self._room(tenant_id, guardian)
        at = self.stamp()
        person_id, profile_id = new_id("p"), new_id("pp")
        guardian_id = str(guardian["personId"])
        person = person_item(
            person_id=person_id,
            cognito_sub=None,
            given_name=given_name,
            family_name=family_name,
            phone_e164="",
        )
        person["dateOfBirth"] = date_of_birth
        profile = patient_profile_item(
            patient_profile_id=profile_id, person_id=person_id, tenant_id=tenant_id
        )
        number = People(self._repo).number_patient(tenant_id)
        profile.update(
            patientNumber=number,
            source="GUARDIAN",
            createdByPersonId=guardian_id,
            guardianPersonId=guardian_id,
            guardianRelation=relation,
            guardianSince=at,
            guardianMethod="WEB",
        )
        person["patientProfiles"] = [patient_profile_summary(profile)]
        self._repo.change_together(
            creates=[
                (keys.person(person_id), person),
                (keys.patient_profile(tenant_id, profile_id), profile),
                *self._consents(
                    child_id=person_id,
                    guardian_id=guardian_id,
                    relation=relation,
                    method="WEB",
                    at=at,
                ),
                *register.entries(
                    tenant_id=tenant_id,
                    patient_profile_id=profile_id,
                    person_id=person_id,
                    given_name=given_name,
                    family_name=family_name,
                    phone_e164=None,
                    patient_number=number,
                    date_of_birth=date_of_birth,
                ),
            ],
            updates=[self._listed(guardian, profile_id, add=True)],
            conflict="your list of children has just changed; look again",
        )
        return profile, person

    def link(
        self,
        *,
        tenant_id: str,
        guardian: Item,
        profile: Item,
        person: Item,
        relation: str,
        method: str,
        by_person_id: str,
    ) -> Item:
        """Put a patient who is already on the register in a guardian's care."""
        if profile.get("guardianPersonId"):
            raise Conflict(
                "somebody looks after this patient already", detail={"rule": "HAS_GUARDIAN"}
            )
        if str(person["personId"]) == str(guardian["personId"]):
            raise Conflict("nobody is their own guardian")
        self._room(tenant_id, guardian)
        at = self.stamp()
        profile_id = str(profile["patientProfileId"])
        named = {
            "guardianPersonId": str(guardian["personId"]),
            "guardianRelation": relation,
            "guardianSince": at,
            "guardianMethod": method,
            "guardianLinkedBy": by_person_id,
        }
        self._repo.change_together(
            creates=self._consents(
                child_id=str(person["personId"]),
                guardian_id=str(guardian["personId"]),
                relation=relation,
                method=method,
                at=at,
            ),
            updates=[
                (keys.patient_profile(tenant_id, profile_id), named, None),
                self._listed(guardian, profile_id, add=True),
            ],
            conflict="this record has just changed; look again",
        )
        return {**profile, **named}

    def end(self, *, tenant_id: str, profile: Item, reason: str | None = None) -> None:
        """Take a patient out of their guardian's care, and withdraw what was agreed for them."""
        guardian_id = str(profile.get("guardianPersonId") or "")
        if not guardian_id:
            raise NotFound("nobody looks after this patient")
        at = self.stamp()
        profile_id = str(profile["patientProfileId"])
        self._repo.update_existing(
            keys.patient_profile(tenant_id, profile_id),
            set_values={
                "guardianEndedAt": at,
                **({"guardianEndedReason": reason} if reason else {}),
            },
            remove=(
                "guardianPersonId",
                "guardianRelation",
                "guardianSince",
                "guardianMethod",
                "guardianLinkedBy",
            ),
            what="patient",
            expect=("guardianPersonId", guardian_id),
        )
        guardian = self._repo.get(keys.person(guardian_id))
        if guardian:
            key, values, _expect = self._listed(guardian, profile_id, add=False)
            self._repo.update_existing(key, set_values=values, what="person")
        for consent in self._repo.query_partition(
            keys.person(str(profile["personId"])).pk, sk_prefix="CONSENT#"
        ):
            if (
                consent.get("grantedByPersonId") == guardian_id
                and consent.get("purpose") in PURPOSES
                and not consent.get("withdrawnAt")
            ):
                self._repo.update_existing(
                    keys.Key(str(consent["pk"]), str(consent["sk"])),
                    set_values={"withdrawnAt": at},
                    what="consent",
                )

    def end_all(self, *, tenant_id: str, guardian: Item) -> None:
        """Before a guardian's record is erased, so no child is left in nobody's care."""
        wanted = [str(c) for c in guardian.get("children") or []]
        profiles = self._repo.get_many([keys.patient_profile(tenant_id, c) for c in wanted])
        for profile in profiles.values():
            if profile.get("guardianPersonId") == guardian["personId"]:
                self.end(tenant_id=tenant_id, profile=profile)

    @staticmethod
    def _listed(
        guardian: Item, profile_id: str, *, add: bool
    ) -> tuple[keys.Key, Item, tuple[str, Any] | None]:
        now = [str(c) for c in guardian.get("children") or [] if c != profile_id]
        after = [*now, profile_id] if add else now
        expect = ("children", guardian["children"]) if guardian.get("children") else None
        return keys.person(str(guardian["personId"])), {"children": after}, expect

    # ------------------------------------------------------------------- codes
    def give_code(self, *, tenant_id: str, patient_profile_id: str) -> tuple[str, str]:
        """A code for a young person to read to their guardian, good for a day, once."""
        now: dt.datetime = self._clock()
        ends = now + rules.CODE_LIFE
        for _ in range(5):
            code = rules.new_code()
            key = keys.guardian_code(tenant_id, code)
            if self._repo.get(key):
                continue
            until = ends.astimezone(dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
            self._repo.put(
                key,
                {
                    "type": "GUARDIAN_CODE",
                    "tenantId": tenant_id,
                    "patientProfileId": patient_profile_id,
                    "until": until,
                    "expiresAt": int(ends.timestamp()),
                },
            )
            return code, until
        raise Conflict("no code could be made; try again")

    def spend_code(self, *, tenant_id: str, code: str) -> str:
        """The patient a code stands for. Used up by being asked for."""
        key = keys.guardian_code(tenant_id, code)
        held = self._repo.get(key, consistent=True)
        now: dt.datetime = self._clock()
        if held is None or int(held["expiresAt"]) <= int(now.timestamp()):
            raise NotFound("that code is not right, or its day is over")
        self._repo.delete(key)
        return str(held["patientProfileId"])
