"""The privacy notice, read aloud at the desk (FR-PRV-01, ADR 0044).

    PUT /patients/{id}/privacy-notice   what they said, once it has been read

The same answer can come with a new record (POST /patients). It is kept as
consent records on the person, with the version, the language, who read it and
when. Saying no later withdraws the ones given at the desk.
"""

from __future__ import annotations

from typing import Any

from atria.core import desk_notice as rules
from atria.core import guardians as ages
from atria.core.errors import Conflict
from atria.core.principal import Principal
from atria.data import keys
from atria.data.guardians import Guardians
from atria.data.repository import Item, Repository
from atria.http import audit, requests
from atria.services.patients import family


def answers_for_a_child(repo: Repository, tenant_id: str, date_of_birth: object) -> bool:
    """Whether a parent or guardian is the one to ask (FR-PRV-02)."""
    store = Guardians(repo)
    pack = store.pack(tenant_id)
    return ages.is_minor(date_of_birth, pack, today=store.today(pack))


def read_out(
    repo: Repository, principal: Principal, raw: object, date_of_birth: object
) -> dict[str, str]:
    """The answer the desk sent, with whose it is, who read the notice out and when."""
    store = Guardians(repo)
    child = answers_for_a_child(repo, principal.tenant_id, date_of_birth)
    return rules.standing(
        rules.answer_given(raw, list(store.pack(principal.tenant_id)["languages"])),
        answered_by=rules.GUARDIAN if child else rules.PATIENT,
        asked_by=principal.person_id,
        at=store.stamp(),
    )


def view(repo: Repository, profile: Item, person: Item) -> dict[str, Any] | None:
    """For the desk's record view, with the name of whoever read it out."""
    standing = rules.where_it_stands(profile, person)
    if not standing or standing["how"] != "DESK":
        return standing
    reader = repo.get(keys.person(str(person["privacyNotice"].get("askedByPersonId")))) or {}
    name = " ".join(str(reader[f]) for f in ("givenName", "familyName") if reader.get(f))
    return {**standing, "askedBy": name or None}


def answer(repo: Repository, principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    patient_id = requests.path_parameter(event, "id")
    profile, person = family.patient(repo, principal, patient_id)
    person_id = str(person.get("personId"))
    family.at_the_desk(principal, person_id)
    kept = read_out(repo, principal, requests.json_body(event), person.get("dateOfBirth"))
    before = rules.where_it_stands(profile, person)
    if before and before["how"] != "DESK":
        # They agreed in writing, or their guardian did: deleting ends that.
        raise Conflict("this patient agreed already", detail={"rule": "AGREED_ALREADY"})
    # The new answer takes the place of the last one, in both directions.
    withdraw = [
        (keys.Key(str(c["pk"]), str(c["sk"])), {"withdrawnAt": kept["at"]}, None)
        for c in repo.query_partition(keys.person(person_id).pk, sk_prefix="CONSENT#")
        if c.get("method") == rules.METHOD and not c.get("withdrawnAt")
    ]
    repo.change_together(
        updates=[(keys.person(person_id), {"privacyNotice": kept}, None), *withdraw],
        creates=[
            (keys.consent_record(person_id, kept["at"], c["consentRecordId"]), c)
            for c in rules.consents(kept, person_id)
        ],
        conflict="that record has just changed; look again",
    )
    audit.changed("privacyNotice", (before or {}).get("answer"), kept["answer"])
    return {
        "patientProfileId": patient_id,
        "privacyNotice": view(repo, profile, {**person, "privacyNotice": kept}),
    }
