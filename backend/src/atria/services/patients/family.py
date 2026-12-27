"""The front desk's part in a family (FR-ACC-16, ADR 0039).

    PUT    /patients/{id}/guardian   link a child to a guardian who has an account
    DELETE /patients/{id}/guardian   end that link, saying why
    POST   /patients/{id}/account    join a new account to the record it belongs to

A child the hospital already knows is linked here, by somebody who has seen the
papers: a name and a birthday are not enough to be shown a child's visits. The
same desk joins an account to a record that never had one, which is what a
young person needs who comes of age: they register, and the desk gives them the
record their guardian kept, history and all.

Nobody does either for themselves or their own child.
"""

from __future__ import annotations

from typing import Any

from atria.core import guardians as rules
from atria.core import permissions
from atria.core.errors import Conflict, Forbidden, Invalid, NotFound
from atria.core.permissions import Subject
from atria.core.principal import Principal
from atria.data import keys, register
from atria.data.booking import PATIENT_INDEX
from atria.data.guardians import Guardians
from atria.data.repository import Item, Repository
from atria.http import audit, requests
from atria.services.identity import deletion

MAX_REASON = 200


def people_near(repo: Repository, tenant_id: str, profile: Item, person: Item) -> dict[str, Any]:
    """Who looks after this patient, and whom they look after, for the desk's record view."""
    store = Guardians(repo)
    pack = store.pack(tenant_id)
    today = store.today(pack)
    guardian_id = profile.get("guardianPersonId")
    guardian = None
    if guardian_id:
        found = repo.get(keys.person(str(guardian_id))) or {}
        guardian = {
            "patientProfileId": own_profile(found, tenant_id),
            "givenName": found.get("givenName"),
            "familyName": found.get("familyName"),
            "phoneE164": found.get("phoneE164"),
            "relation": profile.get("guardianRelation"),
            "since": profile.get("guardianSince"),
        }
    return {
        "underAge": rules.is_minor(person.get("dateOfBirth"), pack, today=today),
        "guardian": guardian,
        "children": [
            {
                "patientProfileId": child["patientProfileId"],
                "givenName": theirs.get("givenName"),
                "familyName": theirs.get("familyName"),
                "dateOfBirth": theirs.get("dateOfBirth"),
                "relation": child.get("guardianRelation"),
                "ofAge": not rules.is_minor(theirs.get("dateOfBirth"), pack, today=today),
            }
            for child, theirs in store.children(tenant_id, person)
        ]
        if person.get("children")
        else [],
    }


def own_profile(person: Item, tenant_id: str) -> str | None:
    for held in person.get("patientProfiles") or []:
        if held.get("tenantId") == tenant_id:
            return str(held["patientProfileId"])
    return None


def patient(
    repo: Repository, principal: Principal, patient_id: str, *, what: str = "patient"
) -> tuple[Item, Item]:
    profile = repo.get(keys.patient_profile(principal.tenant_id, patient_id), consistent=True)
    if not profile or profile.get("deletedAt") or profile.get("deletionPurgeAt"):
        raise NotFound(f"no such {what}")
    person = repo.get(keys.person(str(profile["personId"])), consistent=True) or {}
    return profile, person


def at_the_desk(principal: Principal, *about: str) -> None:
    if not principal.is_staff:
        raise Forbidden("only the front desk does this", detail={"permission": "patient.update"})
    permissions.require(
        principal,
        "patient.update",
        Subject(tenant_id=principal.tenant_id, clinic_id=principal.clinic_id),
    )
    if principal.person_id in about:
        raise Forbidden("a colleague does this for you: it is your own family's record")


def link(repo: Repository, principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    child_id = requests.path_parameter(event, "id")
    body = requests.json_body(event)
    profile, person = patient(repo, principal, child_id)
    guardian_profile, guardian = patient(
        repo, principal, str(body.get("guardianPatientProfileId") or ""), what="guardian"
    )
    at_the_desk(principal, str(person.get("personId")), str(guardian.get("personId")))
    relation = rules.relation(body.get("relation"))
    rules.require_consent(body)
    store = Guardians(repo)
    pack = store.pack(principal.tenant_id)
    today = store.today(pack)
    if not person.get("dateOfBirth"):
        raise Conflict(
            "the patient's date of birth is needed first", detail={"rule": "CHILD_AGE_UNKNOWN"}
        )
    if not rules.is_minor(person["dateOfBirth"], pack, today=today):
        raise Conflict("they are of age, and need no guardian", detail={"rule": "OF_AGE"})
    rules.require_of_age(guardian, pack, today=today)
    if not guardian.get("cognitoSub"):
        # Without a sign-in there is nobody to show the visits to.
        raise Conflict(
            "the guardian needs an Atria account of their own first",
            detail={"rule": "GUARDIAN_NO_ACCOUNT"},
        )
    store.link(
        tenant_id=principal.tenant_id,
        guardian=guardian,
        profile=profile,
        person=person,
        relation=relation,
        method="DESK",
        by_person_id=principal.person_id,
    )
    audit.changed("guardian", None, str(guardian_profile["patientProfileId"]))
    profile, person = patient(repo, principal, child_id)
    return people_near(repo, principal.tenant_id, profile, person)


def unlink(repo: Repository, principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    child_id = requests.path_parameter(event, "id")
    reason = " ".join(str(requests.json_body(event).get("reason") or "").split())
    if not 3 <= len(reason) <= MAX_REASON:
        raise Invalid(f"say why, in 3 to {MAX_REASON} characters")
    profile, person = patient(repo, principal, child_id)
    guardian_id = str(profile.get("guardianPersonId") or "")
    if not guardian_id:
        raise NotFound("nobody looks after this patient")
    at_the_desk(principal, str(person.get("personId")), guardian_id)
    guardian = repo.get(keys.person(guardian_id)) or {}
    Guardians(repo).end(tenant_id=principal.tenant_id, profile=profile, reason=reason)
    audit.changed("guardian", own_profile(guardian, principal.tenant_id), None)
    profile, person = patient(repo, principal, child_id)
    return people_near(repo, principal.tenant_id, profile, person)


def join_account(repo: Repository, principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    """Give a record with no sign-in the account its owner has just made.

    The account's own record is a few minutes old and empty; it goes, and the
    sign-in, the number and the address move to the record with the history.
    """
    record_id = requests.path_parameter(event, "id")
    body = requests.json_body(event)
    profile, person = patient(repo, principal, record_id)
    account_id = str(body.get("accountPatientProfileId") or "")
    if account_id == record_id:
        raise Invalid("that is the same record")
    account_profile, account = patient(repo, principal, account_id, what="account")
    at_the_desk(principal, str(person.get("personId")), str(account.get("personId")))
    if person.get("cognitoSub"):
        raise Conflict("this record has an account already", detail={"rule": "RECORD_HAS_ACCOUNT"})
    subject = account.get("cognitoSub")
    if not subject:
        raise Conflict("that record has no account to move", detail={"rule": "NO_ACCOUNT"})
    if account.get("memberships") or account.get("children"):
        raise Conflict(
            "that account is a colleague's, or looks after children",
            detail={"rule": "ACCOUNT_IN_USE"},
        )
    visits = repo.query_index(PATIENT_INDEX, "patientProfileId", account_id, limit=1)
    if visits or account_profile.get("guardianPersonId"):
        # Two histories are never merged: which of them is right cannot be guessed.
        raise Conflict(
            "that account has visits of its own already", detail={"rule": "ACCOUNT_IN_USE"}
        )
    if account.get("dateOfBirth") and account["dateOfBirth"] != person.get("dateOfBirth"):
        raise Conflict("the two were not born the same day", detail={"rule": "NOT_THE_SAME_PERSON"})

    at = Guardians(repo).stamp()
    moved = {
        field: account[field]
        for field in (
            "cognitoSub",
            "email",
            "phoneE164",
            "phoneVerifiedAt",
            "preferredLanguage",
            # What they agreed to when they signed up is theirs on this record too.
            "termsAcceptedAt",
            "termsVersion",
        )
        if account.get(field)
    }
    # The sign-in leaves the one before it joins the other, in one transaction:
    # a subject on two people signs nobody in (People.by_cognito_sub).
    repo.change_together(
        updates=[
            (
                keys.person(str(person["personId"])),
                {**moved, "accountJoinedAt": at},
                None,
            ),
            (
                keys.person(str(account["personId"])),
                {"cognitoSub": f"joined-{account['personId']}", "joinedInto": person["personId"]},
                ("cognitoSub", subject),
            ),
            (
                keys.patient_profile(principal.tenant_id, account_id),
                {"deletedAt": at, "joinedInto": record_id},
                None,
            ),
        ],
        conflict="that account has just changed; look again",
    )
    emptied = keys.person(str(account["personId"]))
    repo.update_existing(
        emptied,
        set_values={"givenName": "Joined", "familyName": "account", "erasedAt": at},
        remove=("cognitoSub", "email", "phoneE164", "phoneVerifiedAt", "dateOfBirth"),
        what="person",
    )
    held = register.Register(repo)
    held.remove(principal.tenant_id, account_id)
    held.replace(
        principal.tenant_id,
        record_id,
        register.entries(
            tenant_id=principal.tenant_id,
            patient_profile_id=record_id,
            person_id=str(person["personId"]),
            given_name=str(person.get("givenName") or ""),
            family_name=str(person.get("familyName") or ""),
            phone_e164=moved.get("phoneE164") or person.get("phoneE164") or None,
            patient_number=profile.get("patientNumber"),
            date_of_birth=person.get("dateOfBirth"),
        ),
    )
    # The token in their hand still names the empty record: the next one will not.
    deletion.sign_in({"personId": person["personId"], "cognitoSub": subject}, sign_out=True)
    audit.changed("account", None, account_id)
    return {"patientProfileId": record_id, "hasAccount": True}
