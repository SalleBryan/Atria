"""A guardian's children, from the guardian's own account (FR-ACC-16, FR-PRV-02, ADR 0039).

    GET    /me/children          the children this person looks after
    POST   /me/children          add one: a new patient, or one who gave a code
    DELETE /me/children/{id}     stop looking after one
    POST   /me/guardian-code     a young person's code, to give their guardian

A new child is a new patient record with nothing in it, so anybody of age may
add one: what they then see is only what they do themselves. A child the
hospital already knows has a record worth protecting, so they are never found
from here by name and birthday. Either the young person gives their guardian a
code, or the front desk links the two after seeing papers (services/patients).

Booking and reading a child's visits needs no route here: the same routes as
for oneself, with the child named in a header (http.access.stand_in).
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from atria.core import guardians as rules
from atria.core.errors import AtriaError, Conflict, Forbidden, Invalid
from atria.core.principal import Principal
from atria.data import keys
from atria.data.booking import FUTURE_YEARS, Booking
from atria.data.guardians import Guardians
from atria.data.people import People
from atria.data.repository import Item
from atria.http import requests

# States in which a visit is still to come.
AHEAD = ("REQUESTED", "BOOKED", "CONFIRMED", "RESCHEDULED", "DISRUPTED", "ARRIVED", "IN_PROGRESS")


def view(profile: Item, person: Item, pack: dict[str, Any], *, today: dt.date) -> dict[str, Any]:
    born = str(person.get("dateOfBirth") or "")
    of_age_on = rules.comes_of_age(dt.date.fromisoformat(born), pack) if born else None
    return {
        "patientProfileId": profile["patientProfileId"],
        "patientNumber": profile.get("patientNumber"),
        "givenName": person.get("givenName"),
        "familyName": person.get("familyName"),
        "dateOfBirth": born or None,
        "relation": profile.get("guardianRelation"),
        "since": profile.get("guardianSince"),
        "hasAccount": bool(person.get("cognitoSub")),
        # The link ends by itself on this day; after it the record is theirs alone.
        "comesOfAgeOn": of_age_on.isoformat() if of_age_on else None,
        "ofAge": bool(of_age_on and today >= of_age_on),
    }


def visits_ahead(data: Booking, tenant_id: str, patient_profile_id: str) -> int:
    now = data.now()
    found = data.appointments_for_patient(
        tenant_id,
        patient_profile_id,
        since=now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        until=now.replace(year=now.year + FUTURE_YEARS).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )
    return sum(1 for a in found if a.get("state") in AHEAD)


def _guardian(people: People, principal: Principal) -> Item:
    if not principal.patient_profile_id:
        raise Forbidden("only a patient's own account looks after children")
    person = people.person_record(principal.person_id)
    if person.get("deletion"):
        raise Conflict("this account is deleted; restore it first")
    return person


def listed(people: People, principal: Principal) -> dict[str, Any]:
    person = _guardian(people, principal)
    store = Guardians(people.repository)
    pack = store.pack(principal.tenant_id)
    today = store.today(pack)
    tenant = people.repository.get(keys.tenant(principal.tenant_id)) or {}
    return {
        "children": [
            view(profile, child, pack, today=today)
            for profile, child in store.children(principal.tenant_id, person)
        ],
        "most": rules.most_children(tenant),
        "ageOfMajority": rules.age_of_majority(pack),
    }


def add(people: People, principal: Principal, body: dict[str, Any]) -> dict[str, Any]:
    guardian = _guardian(people, principal)
    store = Guardians(people.repository)
    pack = store.pack(principal.tenant_id)
    today = store.today(pack)
    rules.require_of_age(guardian, pack, today=today)
    relation = rules.relation(body.get("relation"))
    rules.require_consent(body)

    if body.get("code"):
        # The young person has an account of their own and chose to show the code.
        profile_id = store.spend_code(
            tenant_id=principal.tenant_id, code=rules.read_code(body["code"])
        )
        profile = people.repository.require(
            keys.patient_profile(principal.tenant_id, profile_id), what="patient"
        )
        child = people.person_record(str(profile["personId"]))
        if not rules.is_minor(child.get("dateOfBirth"), pack, today=today):
            raise Conflict("they are of age, and need no guardian", detail={"rule": "OF_AGE"})
        profile = store.link(
            tenant_id=principal.tenant_id,
            guardian=guardian,
            profile=profile,
            person=child,
            relation=relation,
            method="WEB",
            by_person_id=principal.person_id,
        )
        return view(profile, child, pack, today=today)

    born = rules.born_on(body.get("dateOfBirth"), today=today)
    if not rules.is_minor(born.isoformat(), pack, today=today):
        raise Invalid(
            "somebody of age has an account of their own",
            detail={"rule": "OF_AGE", "ageOfMajority": rules.age_of_majority(pack)},
        )
    profile, child = store.register_child(
        tenant_id=principal.tenant_id,
        guardian=guardian,
        given_name=rules.name(body.get("givenName"), "givenName"),
        family_name=rules.name(body.get("familyName"), "familyName"),
        date_of_birth=born.isoformat(),
        relation=relation,
    )
    return view(profile, child, pack, today=today)


def stop(people: People, principal: Principal, patient_profile_id: str) -> dict[str, Any]:
    _guardian(people, principal)
    store = Guardians(people.repository)
    profile = people.repository.get(keys.patient_profile(principal.tenant_id, patient_profile_id))
    if not profile or profile.get("guardianPersonId") != principal.person_id:
        raise Forbidden("you do not look after that patient", detail={"rule": "NOT_THEIR_GUARDIAN"})
    child = people.person_record(str(profile["personId"]))
    ahead = visits_ahead(
        Booking(people.repository, clock=store.clock), principal.tenant_id, patient_profile_id
    )
    if ahead and store.guardian_of(principal.tenant_id, profile, child):
        # Nobody would hear about them, or be able to call them off.
        raise Conflict(
            "they have visits to come; cancel those first",
            detail={"rule": "VISITS_AHEAD", "visits": ahead},
        )
    store.end(tenant_id=principal.tenant_id, profile=profile)
    return {"stopped": True}


def code(people: People, principal: Principal) -> dict[str, Any]:
    person = _guardian(people, principal)
    store = Guardians(people.repository)
    pack = store.pack(principal.tenant_id)
    if not rules.is_minor(person.get("dateOfBirth"), pack, today=store.today(pack)):
        raise Conflict("only somebody under age needs a guardian", detail={"rule": "OF_AGE"})
    profile_id = str(principal.patient_profile_id)
    profile = people.repository.get(keys.patient_profile(principal.tenant_id, profile_id)) or {}
    if profile.get("guardianPersonId"):
        raise Conflict("a guardian is linked already", detail={"rule": "HAS_GUARDIAN"})
    given, until = store.give_code(tenant_id=principal.tenant_id, patient_profile_id=profile_id)
    return {"code": given, "until": until}


def own_guardian(people: People, principal: Principal, person: Item) -> dict[str, Any]:
    """What GET /me says of somebody's age: under it, and whether a guardian is linked."""
    if not principal.patient_profile_id:
        return {}
    store = Guardians(people.repository)
    pack = store.pack(principal.tenant_id)
    if not rules.is_minor(person.get("dateOfBirth"), pack, today=store.today(pack)):
        # Whether to ask for the list at all: most people look after nobody here.
        looked_after = len(person.get("children") or [])
        return {"underAge": False, "guardian": None, "childrenCount": looked_after}
    profile = (
        people.repository.get(
            keys.patient_profile(principal.tenant_id, principal.patient_profile_id)
        )
        or {}
    )
    guardian_id = profile.get("guardianPersonId")
    found = people.repository.get(keys.person(str(guardian_id))) if guardian_id else None
    return {
        "underAge": True,
        "childrenCount": 0,
        "guardian": {
            "givenName": found.get("givenName"),
            "familyName": found.get("familyName"),
            "relation": profile.get("guardianRelation"),
        }
        if found
        else None,
    }


def route(people: People, principal: Principal, event: dict[str, Any]) -> dict[str, Any]:
    method = str(event.get("httpMethod", "")).upper()
    resource = str(event.get("resource", ""))
    if resource == "/me/children" and method == "GET":
        return listed(people, principal)
    if resource == "/me/children" and method == "POST":
        return add(people, principal, requests.json_body(event))
    if resource == "/me/children/{id}" and method == "DELETE":
        return stop(people, principal, requests.path_parameter(event, "id"))
    if resource == "/me/guardian-code" and method == "POST":
        return code(people, principal)
    raise AtriaError(f"no handler for {method} {resource}")
