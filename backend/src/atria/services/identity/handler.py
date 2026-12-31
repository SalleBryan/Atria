"""Identity service.

    GET /me          who the caller is, and what this account may do
    PATCH /me        change one's own name, date of birth or language
    POST /me/email   take the email Cognito has just verified (FR-ACC-01)
    GET /hospitals/{code}   which hospital a join code joins (ADR 0049), to anybody

The first endpoint of the API. It returns the resolved caller together with the
permissions their roles carry, which is what a client uses to decide what to
show. The client hides what a role cannot do; the authoriser and the services
are what refuse it (guard rule D-10).

The person's names and contact details come from their person record, so a
screen can greet them and show them what Atria holds. The token carries who
they are, not what they are called; an account with no person record yet,
such as one resolved from its attributes alone, has none of these.

A staff account made by an administrator starts INVITED, holding a temporary
password. It cannot get a token until it has set its own, so its first call
here, which the console makes as it opens, marks it ACTIVE. That is how the
administration console knows who has not signed in yet without asking the
user pool about every account.
"""

from __future__ import annotations

import datetime as dt
import logging
import os
import re
from typing import Any

import boto3
from atria_spec import region_packs

from atria.core import permissions, terms
from atria.core.errors import AtriaError, Conflict, Invalid, NotFound
from atria.core.principal import Principal
from atria.data import keys, register
from atria.data.hospitals import Hospitals
from atria.data.people import People
from atria.data.repository import Repository
from atria.http import audit, requests, responses
from atria.http.handler import api
from atria.services.identity import children, deletion
from atria.services.identity import phone as mobile
from atria.services.notify import push

logger = logging.getLogger("atria.services.identity")

_people: People | None = None


def people() -> People:
    global _people
    if _people is None:
        _people = People(Repository())
    return _people


PERSON_FIELDS = ("givenName", "familyName", "email", "phoneE164")


def person_details(principal: Principal) -> dict[str, str | None]:
    """The caller's own names, email and mobile, from their person record."""
    try:
        person = people().person_record(principal.person_id)
    except NotFound:
        return dict.fromkeys(PERSON_FIELDS)
    if principal.staff_id and principal.tenant_id:
        invited = any(
            m.get("staffMembershipId") == principal.staff_id and m.get("status") == "INVITED"
            for m in person.get("memberships", [])
        )
        if invited:
            people().activate(tenant_id=principal.tenant_id, staff_id=principal.staff_id)
    return {name: str(person.get(name) or "") or None for name in PERSON_FIELDS}


def _hospital(principal: Principal) -> dict[str, Any]:
    """The caller's hospital by name, which is what the pages call it.

    To staff also whether patients are asked how a visit went, so that the page
    is offered.
    """
    tenant = people().repository.get(keys.tenant(principal.tenant_id)) or {}
    named = {"hospitalName": tenant.get("name")}
    if principal.staff_id is None:
        return named
    return {**named, "qualityProgramme": bool(tenant.get("qualityProgrammeEnabled"))}


def joined(event: dict[str, Any]) -> dict[str, Any]:
    """The hospital a join code joins: its name, and nothing else of it.

    The one question here that needs no account, because it is asked by
    somebody about to make one, so that they see which hospital it will be.
    """
    hospital = Hospitals(people().repository).joined_with(requests.path_parameter(event, "code"))
    if hospital is None:
        raise NotFound("no hospital has that code")
    return {"name": hospital.get("name")}


def me(principal: Principal) -> dict[str, Any]:
    """The caller, their account's roles, and the permissions those roles grant."""
    return {
        "personId": principal.person_id,
        "tenantId": principal.tenant_id,
        "roles": list(principal.roles),
        "patientProfileId": principal.patient_profile_id,
        "staffId": principal.staff_id,
        "clinicId": principal.clinic_id,
        "phoneVerified": principal.phone_verified,
        "phoneCodes": False,
        "languages": list(principal.languages),
        "permissions": permissions.granted_to(principal),
        "landing": [permissions.landing_for(role) for role in principal.roles],
        # FR-ACC-11: the console asks an administrator to set up an
        # authenticator before anything else, and their role acts only after.
        "secondFactorRequired": principal.needs_second_factor,
    }


NAME = re.compile(r"^[^\d@#<>]{1,60}$")
E164 = re.compile(r"^\+[1-9]\d{7,14}$")


def missing(person: dict[str, Any]) -> list[str]:
    """What a patient's record still lacks (2026-09-29).

    Google gives Atria a name and an email and nothing else, and the email
    sign-up does not ask for a date of birth, so a patient can arrive
    without the mobile reminders go to, the date of birth the guardian rules
    need, or a recorded agreement to the terms. The app asks for these at
    sign-in until they are given.
    """
    lacking = []
    if not person.get("phoneE164"):
        lacking.append("phone")
    if not person.get("dateOfBirth"):
        lacking.append("dateOfBirth")
    if not person.get("termsAcceptedAt"):
        lacking.append("terms")
    return lacking


USER_POOL_ID = os.environ.get("USER_POOL_ID", "")
_cognito: Any = None


def cognito() -> Any:
    global _cognito
    if _cognito is None:
        _cognito = boto3.client("cognito-idp")
    return _cognito


def languages_for(tenant_id: str) -> list[str]:
    tenant = people().repository.get(keys.tenant(tenant_id)) or {}
    return list(region_packs.region_pack(str(tenant.get("regionPackCode") or "CM"))["languages"])


def edit(
    principal: Principal, body: dict[str, Any], *, confirmed: tuple[str, str] | None = None
) -> dict[str, Any]:
    """Change what a person may change about themselves.

    A name, a date of birth and a language. The email changes through
    Cognito's own verification (POST /me/email), and a confirmed mobile through
    a one-time code, which `confirmed` is: the number, and when it was proven. A patient's register
    entries follow the name, so the desk still finds them.
    """
    repo = people().repository
    person = people().person_record(principal.person_id)
    changes: dict[str, Any] = {}
    for field in ("givenName", "familyName"):
        if field in body:
            value = str(body[field] or "").strip()
            if not NAME.match(value):
                raise Invalid(f"{field} must be a name, without digits")
            changes[field] = value
    if "dateOfBirth" in body:
        raw = body["dateOfBirth"]
        if raw in (None, ""):
            changes["dateOfBirth"] = None
        else:
            try:
                born = dt.date.fromisoformat(str(raw))
            except ValueError as exc:
                raise Invalid("dateOfBirth must be a date, YYYY-MM-DD") from exc
            if born > dt.datetime.now(tz=dt.UTC).date() or born.year < 1900:
                raise Invalid("that date of birth is not possible")
            changes["dateOfBirth"] = born.isoformat()
    if "phoneE164" in body:
        # A mobile is taken here only to fill a record that has none, or to
        # correct one never verified; a verified number changes by code.
        phone = str(body["phoneE164"] or "").strip()
        if not E164.match(phone):
            raise Invalid("phoneE164 must be an international number, such as +237...")
        if person.get("phoneE164") and person.get("phoneVerifiedAt"):
            raise Conflict("a verified mobile changes with a code sent to it")
        changes["phoneE164"] = phone
    if confirmed:
        changes["phoneE164"], changes["phoneVerifiedAt"] = confirmed
    if body.get("acceptTerms") is True and not person.get("termsAcceptedAt"):
        accepted = dt.datetime.now(tz=dt.UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
        changes["termsAcceptedAt"] = accepted
        changes["termsVersion"] = terms.TERMS_VERSION
        repo.put(
            keys.consent_record(principal.person_id, accepted, terms.consent_id()),
            terms.consent(accepted),
        )
    if "preferredLanguage" in body:
        language = str(body["preferredLanguage"] or "")
        allowed = languages_for(principal.tenant_id)
        if language not in allowed:
            raise Invalid(
                "preferredLanguage must be one of the region pack's", detail={"allowed": allowed}
            )
        changes["preferredLanguage"] = language
    if not changes:
        raise Invalid(
            "nothing to change: givenName, familyName, dateOfBirth, preferredLanguage,"
            " phoneE164 or acceptTerms"
        )

    if principal.patient_profile_id and changes.get("dateOfBirth", person.get("dateOfBirth")) != (
        person.get("dateOfBirth")
    ):
        held = repo.get(keys.patient_profile(principal.tenant_id, principal.patient_profile_id))
        if (held or {}).get("guardianPersonId"):
            # It is what ends their guardian's care: the desk's to correct.
            raise Conflict(
                "a date of birth is corrected at the desk while a guardian is linked",
                detail={"rule": "HAS_GUARDIAN"},
            )

    if principal.staff_id and changes.get("phoneE164", person.get("phoneE164")) != person.get(
        "phoneE164"
    ):
        move_sign_in(person, str(changes["phoneE164"]))
        # The last digits say which number it was without keeping it for good:
        # an audit entry is never erased.
        audit.changed("mobile", _ending(person.get("phoneE164")), _ending(changes["phoneE164"]))
    updated = {**person, **changes}
    repo.put(keys.person(principal.person_id), {k: v for k, v in updated.items() if v is not None})
    if principal.patient_profile_id:
        profile = (
            repo.get(keys.patient_profile(principal.tenant_id, principal.patient_profile_id)) or {}
        )
        register.Register(repo).replace(
            principal.tenant_id,
            principal.patient_profile_id,
            register.entries(
                tenant_id=principal.tenant_id,
                patient_profile_id=principal.patient_profile_id,
                person_id=principal.person_id,
                given_name=str(updated.get("givenName") or ""),
                family_name=str(updated.get("familyName") or ""),
                phone_e164=updated.get("phoneE164"),
                patient_number=profile.get("patientNumber"),
                date_of_birth=updated.get("dateOfBirth"),
            ),
        )
    if principal.staff_id and principal.tenant_id:
        from atria.data import people as people_module

        m_key = keys.staff_membership(principal.tenant_id, principal.staff_id)
        membership = repo.get(m_key)
        if membership:
            membership["directorySort"] = people_module.staff_list_sort(
                family_name=str(updated.get("familyName") or ""),
                given_name=str(updated.get("givenName") or ""),
                staff_id=principal.staff_id,
            )
            repo.put(m_key, membership)
        c_key = keys.clinician_profile(principal.tenant_id, principal.staff_id)
        clinician = repo.get(c_key)
        if clinician:
            clinician["givenName"] = updated.get("givenName")
            clinician["familyName"] = updated.get("familyName")
            if clinician.get("registrationYear"):
                clinician["directorySort"] = people_module.directory_sort(
                    registration_year=clinician["registrationYear"],
                    family_name=str(updated.get("familyName") or ""),
                    staff_id=principal.staff_id,
                )
            repo.put(c_key, clinician)

    sub_id = person.get("cognitoSub")
    if sub_id and USER_POOL_ID:
        attrs = []
        if "givenName" in changes:
            attrs.append({"Name": "given_name", "Value": str(changes["givenName"])})
        if "familyName" in changes:
            attrs.append({"Name": "family_name", "Value": str(changes["familyName"])})
        if "givenName" in changes or "familyName" in changes:
            full = f"{updated.get('givenName', '')} {updated.get('familyName', '')}".strip()
            attrs.append({"Name": "name", "Value": full})
        if "preferredLanguage" in changes:
            attrs.append({"Name": "locale", "Value": str(changes["preferredLanguage"])})
        if attrs:
            try:
                cognito().admin_update_user_attributes(
                    UserPoolId=USER_POOL_ID,
                    Username=str(sub_id),
                    UserAttributes=attrs,
                )
            except Exception as exc:
                # Cognito sync is best-effort and does not prevent database update
                logger.warning("Cognito sync failed for %s: %s", sub_id, exc)

    return person_details(principal) | {
        "dateOfBirth": updated.get("dateOfBirth"),
        "preferredLanguage": updated.get("preferredLanguage"),
    }


def _ending(phone: object) -> str:
    return f"...{str(phone)[-4:]}" if phone else ""


def move_sign_in(person: dict[str, Any], phone: str) -> None:
    """Change the mobile a staff account signs in with, before the record says so.

    A colleague with no email signs in with their mobile. Changed on the record
    alone, the sign-in would keep the old number: the list would show a name
    that does not work. Refused rather than half done.
    """
    subject = person.get("cognitoSub")
    if not subject or not USER_POOL_ID:
        return
    attributes = [{"Name": "phone_number", "Value": phone}]
    if not person.get("email"):
        # The administrator who made the account vouched for its number, and it
        # is the only name the account has.
        attributes.append({"Name": "phone_number_verified", "Value": "true"})
    try:
        cognito().admin_update_user_attributes(
            UserPoolId=USER_POOL_ID, Username=str(subject), UserAttributes=attributes
        )
    except Exception as exc:
        code = (getattr(exc, "response", None) or {}).get("Error", {}).get("Code")
        if code == "AliasExistsException":
            raise Conflict("that mobile already signs in to another account") from exc
        raise AtriaError("the mobile could not be changed; try again") from exc


def take_verified_email(principal: Principal) -> dict[str, Any]:
    """Copy the account's email into the person record once Cognito has verified it.

    The client asks Cognito to change the address and confirms the code sent
    to it; this reads the result from Cognito itself rather than trusting the
    body, so an unverified address never reaches a notice.
    """
    person = people().person_record(principal.person_id)
    sub_id = person.get("cognitoSub")
    if not sub_id:
        raise Conflict("this record has no account to take an email from")
    try:
        user = cognito().admin_get_user(UserPoolId=USER_POOL_ID, Username=str(sub_id))
    except Exception as exc:
        raise AtriaError("the account could not be read; try again") from exc
    found = {a["Name"]: a["Value"] for a in user.get("UserAttributes", [])}
    if found.get("email_verified") != "true" or not found.get("email"):
        raise Conflict("that email is not verified yet: enter the code sent to it first")
    people().repository.put(keys.person(principal.person_id), {**person, "email": found["email"]})
    return person_details(principal)


def push_route(principal: Principal, method: str, event: dict[str, Any]) -> dict[str, Any]:
    """Notifications in this browser: the key to subscribe with, keep, forget."""
    if method == "POST":
        return push.subscribe(
            principal.person_id, requests.json_body(event), at=dt.datetime.now(tz=dt.UTC)
        )
    if method == "DELETE":
        body = requests.json_body(event)
        endpoint = str(body.get("endpoint") or "")
        if body.get("all") is True:
            # Signing out of every device ends their notices on every device.
            push.subscriptions().remove_all(principal.person_id)
        elif endpoint:
            push.subscriptions().remove(principal.person_id, endpoint)
        return {"subscribed": False}
    key = push.vapid()
    return {
        "publicKey": key.public_key if key else None,
        # Which browsers are this person's, so one that belongs to whoever
        # signed in before them is not shown as theirs.
        "subscriptions": [
            str(item["subscriptionId"]) for item in push.subscriptions().of(principal.person_id)
        ],
    }


@api
def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """GET /me, PATCH /me, POST /me/email, DELETE /me, POST /me/restore, /me/push, /me/children
    and /me/phone, and GET /hospitals/{code}"""
    if str(event.get("resource", "")) == "/hospitals/{code}":
        return responses.ok(joined(event))
    principal = requests.principal_from(event)
    method = str(event.get("httpMethod", "")).upper()
    resource = str(event.get("resource", ""))
    if resource.startswith(("/me/children", "/me/guardian-code")):
        answer = children.route(people(), principal, event)
        return responses.created(answer) if method == "POST" else responses.ok(answer)
    if resource == "/me/push":
        return responses.ok(push_route(principal, method, event))
    if resource == "/me/phone/code":
        return responses.created(mobile.send(people(), principal, requests.json_body(event)))
    if method == "PATCH" and resource == "/me":
        edit(principal, requests.json_body(event))
    elif resource == "/me/phone/verify":
        body = requests.json_body(event)
        edit(principal, {}, confirmed=mobile.confirmed(people(), principal, body))
    elif method == "POST" and resource == "/me/email":
        take_verified_email(principal)
    elif method == "DELETE" and resource == "/me":
        return responses.ok(
            deletion.delete_own(people(), principal, now=dt.datetime.now(tz=dt.UTC))
        )
    elif method == "POST" and resource == "/me/restore":
        deletion.restore_own(people(), principal)
    person = person_details(principal)
    extra: dict[str, Any] = {}
    try:
        record = people().person_record(principal.person_id)
        extra = {
            "dateOfBirth": record.get("dateOfBirth"),
            "preferredLanguage": record.get("preferredLanguage"),
            "missing": missing(record) if principal.patient_profile_id else [],
            # A patient who deleted their account and signed in again inside
            # the 30 days is offered to take it back (services/identity/deletion.py).
            "deletion": deletion.pending_view(record["deletion"])
            if record.get("deletion")
            else None,
            **children.own_guardian(people(), principal, record),
            **mobile.state(people(), principal, record),
            **_hospital(principal),
        }
    except NotFound:
        pass
    return responses.ok({**me(principal), **person, **extra})
