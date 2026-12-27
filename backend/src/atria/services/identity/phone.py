"""A mobile number confirmed by a code sent to it (FR-ACC-15, ADR 0043).

    POST /me/phone/code      text a code to the number on the caller's record
    POST /me/phone/verify    the code they read, which alone marks it confirmed

The code goes to the number on the record, or to a new one named in the
request: a confirmed number changes only this way, and the record keeps the old
one until the code comes back. It must be a mobile of the hospital's own
country, which also keeps a code from ever going to a number that charges for
being texted.

No code is sent where the deployment has not switched this on (PHONE_CODES),
and the account then does not offer it.
"""

from __future__ import annotations

import os
import re
from typing import Any
from zoneinfo import ZoneInfo

from atria_spec import region_packs
from aws_lambda_powertools import Logger

from atria.core import phone_codes as rules
from atria.core import sms
from atria.core.errors import AtriaError, Conflict, Invalid
from atria.core.principal import Principal
from atria.data import keys
from atria.data.people import People
from atria.data.phone_codes import PhoneCodes, instant
from atria.data.repository import Item

logger = Logger(service="atria-identity")

ON = os.environ.get("PHONE_CODES", "") == "on"
SMS_PROVIDER = os.environ.get("SMS_PROVIDER", sms.SNS)


def _tenant(people: People, tenant_id: str) -> tuple[Item, dict[str, Any]]:
    tenant = people.repository.get(keys.tenant(tenant_id)) or {}
    return tenant, region_packs.region_pack(str(tenant.get("regionPackCode") or "CM"))


def state(people: People, principal: Principal, person: Item) -> dict[str, Any]:
    """What GET /me says of the number: confirmed, and whether a code can be had."""
    tenant, pack = _tenant(people, principal.tenant_id)
    phone = str(person.get("phoneE164") or "")
    reachable = bool(re.match(str(pack["msisdnPattern"]), phone))
    return {
        # From the record and not the token, which was written before the code was.
        "phoneVerified": bool(phone and person.get("phoneVerifiedAt")),
        "phoneCodes": ON and reachable and rules.limits(tenant).per_day > 0,
    }


def _ready(people: People, principal: Principal) -> tuple[Item, Item, dict[str, Any]]:
    person = people.person_record(principal.person_id)
    if person.get("deletion"):
        raise Conflict("this account is deleted; restore it first")
    tenant, pack = _tenant(people, principal.tenant_id)
    if not ON or rules.limits(tenant).per_day == 0:
        raise Conflict("codes are not sent here yet", detail={"rule": "CODES_OFF"})
    return person, tenant, pack


def _number(body: dict[str, Any], person: Item, pack: dict[str, Any]) -> str:
    """The number to text: the one on the record, or the one to put in its place."""
    current = str(person.get("phoneE164") or "")
    phone = str(body.get("phoneE164") or current).strip()
    if not phone:
        raise Conflict("there is no mobile number to confirm", detail={"rule": "NO_NUMBER"})
    if phone == current and person.get("phoneVerifiedAt"):
        raise Conflict("this number is confirmed already", detail={"rule": "CONFIRMED"})
    if not re.match(str(pack["msisdnPattern"]), phone):
        raise Invalid(
            "a code goes only to a mobile number of this country",
            detail={"rule": "NOT_REACHABLE", "dialCode": pack["dialCode"]},
        )
    return phone


def send(people: People, principal: Principal, body: dict[str, Any]) -> dict[str, Any]:
    # Here, so that reading one's own account does not load the providers.
    from atria.services.notify import sender

    person, tenant, pack = _ready(people, principal)
    phone = _number(body, person, pack)
    limits = rules.limits(tenant)
    store = PhoneCodes(people.repository)
    day = store.clock().astimezone(ZoneInfo(str(pack["timezone"]))).date().isoformat()
    code, item = store.make(
        tenant_id=principal.tenant_id,
        person_id=principal.person_id,
        phone=phone,
        replaces=str(person.get("phoneE164") or "") or None,
        day=day,
        limits=limits,
    )
    try:
        sender.send_sms(
            rules.text(code, minutes=limits.minutes, language=person.get("preferredLanguage")),
            phone,
            provider=sms.provider_for(phone, SMS_PROVIDER),
            sender_id=str(tenant.get("smsSenderId") or ""),
        )
    except Exception as exc:
        store.forget(
            tenant_id=principal.tenant_id, person_id=principal.person_id, phone=phone, day=day
        )
        # The kind of failure and no more: a provider may quote the text, and
        # the code is in it.
        logger.error("a phone code was not sent", extra={"failure": type(exc).__name__})
        raise AtriaError("the code could not be sent; try again in a while") from None
    logger.info("phone code sent", extra={"personId": principal.person_id})
    return {
        "sentTo": rules.masked(phone),
        "digits": rules.DIGITS,
        "until": item["until"],
        "nextAt": item["nextAt"],
    }


def confirmed(people: People, principal: Principal, body: dict[str, Any]) -> tuple[str, str]:
    """The number the caller has just shown to be theirs, and when."""
    person, _tenant_item, _pack = _ready(people, principal)
    store = PhoneCodes(people.repository)
    phone = store.check(
        person_id=principal.person_id,
        current=str(person.get("phoneE164") or "") or None,
        code=body.get("code"),
    )
    return phone, instant(store.clock())
