"""The shape of every request that carries a body (NFR-SEC-05).

One definition, held twice. API Gateway refuses a body of the wrong shape
before any code runs (infra/atria_infra/request_shapes.py), and the service
holds the same request to the same shape again (backend atria.http.shapes), so
a request that reaches a function some other way is still checked.

A shape says what kind of value a field holds and how long it may be. It is
deliberately wider than the rule behind it: a reason may be 500 characters, and
the shape stops at 2,000. What is wrong with a value a person typed is said by
the service, in words that help them; the shape only turns away what no Atria
screen can send. A field a shape does not name is left to the service, which
knows whether it belongs there.

These are JSON Schema, draft 4, in the subset API Gateway reads.
"""

from __future__ import annotations

from typing import Any

Shape = dict[str, Any]

# No body Atria takes comes near this. API Gateway itself would pass 10 MB on.
MAX_BODY_BYTES = 64 * 1024


def text(longest: int) -> Shape:
    return {"type": ["string", "null"], "maxLength": longest}


ID = text(100)
NAME = text(200)
WHEN = text(40)
PHONE = text(40)
WORDS = text(2_000)
FLAG: Shape = {"type": ["boolean", "null"]}
WHOLE: Shape = {"type": ["integer", "null"]}
NUMBER: Shape = {"type": ["number", "string", "null"]}
"""A coordinate, which the service also reads from text."""


def some(item: Shape) -> Shape:
    return {"type": ["array", "null"], "items": item}


def one(**fields: Shape) -> Shape:
    """An object with these fields, none of them needed."""
    return {"type": ["object", "null"], "properties": fields}


def body(*needed: str, **fields: Shape) -> Shape:
    """A whole request body. `needed` are the fields every caller must send."""
    shape: Shape = {"type": "object", "properties": fields}
    if needed:
        shape["required"] = list(needed)
    return shape


WORD_LIST = some({"type": "string", "maxLength": 200})
SPAN = one(start=text(10), end=text(10))
WEEK: Shape = {"type": ["object", "null"], "additionalProperties": SPAN}
INTAKE = {
    "consent": FLAG,
    "method": text(40),
    "answers": {
        "type": ["object", "null"],
        "additionalProperties": {"type": ["string", "number", "boolean", "null"], "maxLength": 4_000},
    },
}
NOTICE = {"answer": text(40), "version": text(40), "language": text(10)}
PRIVATE_LOCATION = one(building=NAME, floor=NAME, directions=WORDS, lat=NUMBER, lng=NUMBER)
QUEUE_RULES = {
    "holdMinutes": WHOLE,
    "lateGraceMinutes": WHOLE,
    "maxBypass": WHOLE,
    "inviteLeadMinutes": WHOLE,
    "inviteFanout": WHOLE,
    "inviteOpenMinutes": WHOLE,
    "earlyCallInvites": text(40),
}
CLINICIAN = {
    "specialty": NAME,
    "registrationYear": WHOLE,
    "ordreNumber": NAME,
    "languages": WORD_LIST,
    "qualifications": WORD_LIST,
}
APPOINTMENT_TYPE = {
    "name": NAME,
    "code": NAME,
    "serviceLine": text(40),
    "durationUnits": WHOLE,
    "bufferUnits": WHOLE,
    "bookableBy": text(40),
    "minNoticeMinutes": WHOLE,
    "maxAdvanceDays": WHOLE,
    "cancellationWindowMinutes": WHOLE,
    "feeBandId": ID,
    "clinicIds": WORD_LIST,
    "active": FLAG,
    "intakeFormId": ID,
}
# How a booking reached the desk, for a visit and for a place in the queue alike.
CHANNEL = {
    "channel": text(40),
    "callbackPhone": PHONE,
    "referringFacility": NAME,
    "referringClinicianName": NAME,
    "referralNote": WORDS,
}

# By name, because a name is what API Gateway calls a model.
SHAPES: dict[str, Shape] = {
    "Booking": body(
        "appointmentTypeId",
        "clinicianProfileId",
        "startAt",
        appointmentTypeId=ID,
        clinicianProfileId=ID,
        startAt=WHEN,
        patientProfileId=ID,
        referralId=ID,
        careContextId=ID,
        reason=WORDS,
        intake=one(**INTAKE),
        **CHANNEL,
    ),
    "Cancellation": body(cancelledBy=text(40), reason=WORDS),
    "Move": body("startAt", startAt=WHEN, clinicianProfileId=ID, reason=WORDS),
    "VisitAction": body(reason=WORDS, urgent=FLAG, answer=text(40), clinicianProfileId=ID),
    "IntakeAnswers": body(**INTAKE),
    "Feedback": body(
        waitingScore=WHOLE,
        clarityScore=WHOLE,
        respectScore=WHOLE,
        wouldReturn=FLAG,
        flagged=FLAG,
        comment=text(4_000),
    ),
    "Payment": body(attemptId=ID, phone=PHONE),
    "Reason": body(reason=WORDS, note=WORDS),
    "Ticket": body(patientProfileId=ID, reason=WORDS, **CHANNEL),
    "CallNext": body(clinicianProfileId=ID, overrideHold=FLAG, reason=WORDS),
    "Invites": body(appointmentIds=WORD_LIST),
    "Session": body(
        date=WHEN,
        startTime=text(10),
        endTime=text(10),
        rosteredClinicianCount=WHOLE,
        appointmentTypeId=ID,
    ),
    "SessionDoctors": body(rosteredClinicianCount=WHOLE),
    "QueueRules": body(**QUEUE_RULES),
    "Patient": body(
        givenName=NAME,
        familyName=NAME,
        phoneE164=PHONE,
        dateOfBirth=WHEN,
        preferredLanguage=text(10),
        privacyNotice=one(**NOTICE),
        sameNumberConfirmed=FLAG,
        samePersonConfirmed=FLAG,
        checkOnly=FLAG,
    ),
    "Guardian": body(guardianPatientProfileId=ID, relation=text(40), consent=FLAG),
    "PrivacyNotice": body(**NOTICE),
    "JoinAccount": body(accountPatientProfileId=ID),
    "Hours": body(days=WEEK),
    "TimeOff": body(
        kind=text(40),
        reason=WORDS,
        date=WHEN,
        startTime=text(10),
        endTime=text(10),
        **{"from": WHEN, "to": WHEN},
    ),
    "SeenUpTo": body(upTo=WHEN),
    "Staff": body(
        givenName=NAME,
        familyName=NAME,
        phoneE164=PHONE,
        email=text(320),
        clinicId=ID,
        employeeNumber=NAME,
        roles=WORD_LIST,
        **CLINICIAN,
    ),
    "Roles": body(roles=WORD_LIST),
    "Allowance": body(quotaPerMonth=WHOLE),
    "Clinician": body(**CLINICIAN),
    "HospitalSettings": body(
        name=NAME,
        regionPackCode=text(10),
        gridUnitMinutes=WHOLE,
        languages=WORD_LIST,
        guardianConsent=text(40),
        queueEarlyCallInvites=text(40),
        qualityProgrammeEnabled=FLAG,
        ratingAffectsFee=FLAG,
        smsSenderId=text(40),
        emailSenderName=NAME,
        **dict.fromkeys(
            (
                "reminderLeadHours",
                "secondReminderHours",
                "queueMoveThresholdMinutes",
                "queueHoldMinutes",
                "queueLateGraceMinutes",
                "queueMaxBypass",
                "queueInviteLeadMinutes",
                "queueInviteFanout",
                "queueInviteOpenMinutes",
                "noShowStrikeThreshold",
                "noShowStrikeWindowDays",
                "childrenPerGuardian",
                "smsDailyCapXaf",
                "smsAfterPushMinutes",
            ),
            WHOLE,
        ),
    ),
    "Unit": body(
        name=NAME,
        address=WORDS,
        phone=PHONE,
        description=WORDS,
        services=WORD_LIST,
        openingHours=WEEK,
        opensOnHolidays=FLAG,
        location=PRIVATE_LOCATION,
    ),
    "AppointmentType": body(**APPOINTMENT_TYPE),
    "IntakeForm": body(name=NAME, fields=some({"type": "object"})),
    "FeeBand": body(practice=NAME, baseAmountMinor=WHOLE, scheduleReference=WORDS),
    "Me": body(
        givenName=NAME,
        familyName=NAME,
        dateOfBirth=WHEN,
        phoneE164=PHONE,
        preferredLanguage=text(10),
        acceptTerms=FLAG,
    ),
    "PushSubscription": body(
        endpoint=WORDS,
        keys=one(p256dh=text(400), auth=text(400)),
        label=text(400),
        all=FLAG,
    ),
    "Child": body(
        code=text(40),
        relation=text(40),
        consent=FLAG,
        givenName=NAME,
        familyName=NAME,
        dateOfBirth=WHEN,
    ),
    "PhoneCode": body(phoneE164=PHONE, code=text(40)),
    "WhoseData": body(patientProfileId=ID),
}

# The shape each route's body has, by method and API Gateway resource path.
BODIES: dict[tuple[str, str], str] = {
    ("POST", "/appointments"): "Booking",
    ("DELETE", "/appointments/{id}"): "Cancellation",
    ("POST", "/appointments/{id}/reschedule"): "Move",
    **{
        ("POST", f"/appointments/{{id}}/{action}"): "VisitAction"
        for action in (
            "confirm",
            "arrive",
            "start",
            "complete",
            "no-show",
            "undo",
            "left",
            "urgent",
            "invite-reply",
        )
    },
    ("PUT", "/appointments/{id}/care-context"): "IntakeAnswers",
    ("POST", "/appointments/{id}/feedback"): "Feedback",
    ("POST", "/appointments/{id}/payment"): "Payment",
    ("POST", "/appointments/{id}/payment/cash"): "Payment",
    ("POST", "/appointments/{id}/payment/cash/undo"): "Reason",
    ("POST", "/payments/{id}/close"): "Reason",
    ("POST", "/sessions/{id}/tickets"): "Ticket",
    ("POST", "/sessions/{id}/next"): "CallNext",
    ("POST", "/sessions/{id}/invites"): "Invites",
    ("POST", "/clinics/{id}/sessions"): "Session",
    ("PATCH", "/sessions/{id}"): "SessionDoctors",
    ("PATCH", "/clinics/{id}/queue-policy"): "QueueRules",
    ("PATCH", "/sessions/{id}/policy"): "QueueRules",
    ("POST", "/patients"): "Patient",
    ("PUT", "/patients/{id}/guardian"): "Guardian",
    ("DELETE", "/patients/{id}/guardian"): "Reason",
    ("PUT", "/patients/{id}/privacy-notice"): "PrivacyNotice",
    ("POST", "/patients/{id}/account"): "JoinAccount",
    ("PUT", "/clinicians/{id}/hours"): "Hours",
    ("POST", "/clinicians/{id}/time-off"): "TimeOff",
    ("POST", "/clinicians/{id}/changes/seen"): "SeenUpTo",
    ("POST", "/admin/staff"): "Staff",
    ("PATCH", "/admin/staff/{id}/roles"): "Roles",
    ("PUT", "/admin/staff/{id}/priority-allowance"): "Allowance",
    ("PATCH", "/admin/staff/{id}/clinician"): "Clinician",
    ("PATCH", "/admin/settings"): "HospitalSettings",
    ("POST", "/admin/clinics"): "Unit",
    ("PATCH", "/admin/clinics/{id}"): "Unit",
    ("POST", "/admin/appointment-types"): "AppointmentType",
    ("PATCH", "/admin/appointment-types/{id}"): "AppointmentType",
    ("POST", "/admin/intake-forms"): "IntakeForm",
    ("PUT", "/admin/intake-forms/{id}"): "IntakeForm",
    ("PUT", "/admin/fee-bands/{id}"): "FeeBand",
    ("PATCH", "/me"): "Me",
    ("POST", "/me/push"): "PushSubscription",
    ("DELETE", "/me/push"): "PushSubscription",
    ("POST", "/me/children"): "Child",
    ("POST", "/me/phone/code"): "PhoneCode",
    ("POST", "/me/phone/verify"): "PhoneCode",
    ("POST", "/me/export"): "WhoseData",
}

# Of those, the ones a person may also do with nothing to add: an arrival, a
# place in the queue, a cancellation with no reason. API Gateway cannot say "a
# body of this shape, or none": given a shape to check it refuses a request
# without one. So it leaves these to the service, which checks what is sent.
BODY_OPTIONAL: frozenset[tuple[str, str]] = frozenset(
    {route for route, shape in BODIES.items() if shape == "VisitAction"}
    | {
        ("DELETE", "/appointments/{id}"),
        ("POST", "/sessions/{id}/tickets"),
        ("POST", "/sessions/{id}/next"),
        ("POST", "/sessions/{id}/invites"),
        ("POST", "/me/export"),
    }
)

# Writes that take no body, and the one whose body is not Atria's to define.
NO_BODY: frozenset[tuple[str, str]] = frozenset(
    {
        ("DELETE", "/me"),
        ("POST", "/me/restore"),
        ("POST", "/me/email"),
        ("DELETE", "/me/children/{id}"),
        ("POST", "/me/guardian-code"),
        ("POST", "/feedback/{id}/handled"),
        ("POST", "/payments/{id}/check"),
        ("POST", "/sessions/{id}/close"),
        ("DELETE", "/clinicians/{id}/time-off/{groupId}"),
        ("POST", "/admin/staff/{id}/suspend"),
        ("POST", "/admin/staff/{id}/reinstate"),
        ("DELETE", "/admin/staff/{id}"),
        ("POST", "/admin/staff/{id}/restore"),
        ("POST", "/admin/staff/{id}/authenticator"),
        ("POST", "/admin/staff/{id}/temporary-password"),
        ("DELETE", "/admin/patients/{id}"),
        ("POST", "/admin/patients/{id}/restore"),
        ("DELETE", "/admin/clinics/{id}"),
        ("POST", "/webhooks/fapshi"),
        ("POST", "/admin/payment-sandbox/{id}"),
    }
)
