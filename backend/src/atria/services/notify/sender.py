"""The one thing that talks to a provider and writes the message log.

Reads a job from the outbox and does one of three things: sends a notice
(FR-MSG-01, FR-MSG-02, FR-REM-03), arranges a reminder for later (FR-REM-01), or
removes one because the appointment was cancelled (FR-VIS-04). Immediate
notices and reminders arrive the same way, so there is one place that touches
SES, SNS and EventBridge Scheduler, and one place that records having done so.

Everything is read again at send time rather than carried in the job, because
the two can differ: an appointment may have been cancelled since, and a patient
may have changed their number (FR-REM-02, FR-REM-03). A job carrying a stale
number would send to the wrong person and log it as a success.

A failure worth retrying is recorded as FAILED and then raised, so the queue
tries again and eventually parks it on the dead letter queue. A refusal that no
retry will change, such as an opted out number or an unverified address, is
recorded as FAILED and not raised: five identical attempts would only fill the
dead letter queue with messages nobody can act on.
"""

from __future__ import annotations

import contextlib
import datetime as dt
import json
import os
from email.utils import formataddr
from typing import Any

import boto3
from aws_lambda_powertools import Logger
from botocore.exceptions import ClientError

from atria.core import booking as rules
from atria.core import notices, reminders, schedule_notice, sms
from atria.core.errors import Conflict
from atria.data import keys
from atria.data.availability import Availability
from atria.data.booking import Booking
from atria.data.guardians import Guardians
from atria.data.messages import SCHEDULED, Messages
from atria.data.people import People
from atria.data.repository import Item, Repository
from atria.data.terms import VisitTerms
from atria.services.notify import push, smspro
from atria.services.notify.outbox import group_of

logger = Logger(service="atria-sender")

# The verified identity every email is sent from. SES refuses an unverified
# sender, so an unset value is a deployment fault and not a runtime choice.
SENDER = os.environ.get("NOTICE_SENDER", "")

# How the sender reads in an inbox until the hospital gives its own name in
# Settings (emailSenderName). SES checks the address, not this name.
SENDER_NAME = "Atria"

# The web client's public origin, which an email links into. Empty until the
# site is hosted, and then an email simply has no button.
APP_URL = os.environ.get("APP_URL", "")

# SES reports what became of each email through this configuration set
# (FR-MSG-04). Unset, an email is still sent, and simply reported on by no one.
CONFIGURATION_SET = os.environ.get("NOTICE_CONFIGURATION_SET", "")

# Which gateway carries texts in this deployment (ADR 0024).
SMS_PROVIDER = os.environ.get("SMS_PROVIDER", sms.SNS)

SCHEDULE_GROUP = os.environ.get("SCHEDULE_GROUP", "")
SCHEDULER_ROLE_ARN = os.environ.get("SCHEDULER_ROLE_ARN", "")
OUTBOX_QUEUE_ARN = os.environ.get("OUTBOX_QUEUE_ARN", "")
REMINDER_FAILURES_ARN = os.environ.get("REMINDER_FAILURES_ARN", "")

# Provider error codes that describe the message or the recipient rather than
# the moment. Retrying them changes nothing.
PERMANENT = frozenset(
    {
        "MessageRejected",
        "MailFromDomainNotVerifiedException",
        "BadRequestException",
        "InvalidParameter",
        "InvalidParameterValue",
        "InvalidParameterException",
        "AuthorizationError",
        "AuthorizationErrorException",
        "OptedOut",
        "OptedOutException",
    }
)

# A reminder that cannot be delivered within this long of its fire time is not
# worth delivering late; the scheduler gives up and parks it instead.
REMINDER_MAX_AGE = dt.timedelta(hours=1)

_ses: Any = None
_sns: Any = None
_scheduler: Any = None
_booking: Booking | None = None
_people: People | None = None
_messages: Messages | None = None


def ses() -> Any:
    global _ses
    if _ses is None:
        _ses = boto3.client("sesv2")
    return _ses


def sns() -> Any:
    global _sns
    if _sns is None:
        _sns = boto3.client("sns")
    return _sns


def scheduler() -> Any:
    global _scheduler
    if _scheduler is None:
        _scheduler = boto3.client("scheduler")
    return _scheduler


def booking() -> Booking:
    global _booking
    if _booking is None:
        _booking = Booking(Repository())
    return _booking


def people() -> People:
    global _people
    if _people is None:
        _people = People(Repository())
    return _people


def messages() -> Messages:
    global _messages
    if _messages is None:
        _messages = Messages(Repository())
    return _messages


def still_worth_sending(kind: str, state: str) -> bool:
    """A confirmation for an appointment already cancelled would contradict the
    cancellation that followed it, and a reminder for one is simply wrong."""
    if kind in (notices.BOOKING_CONFIRMATION, notices.APPOINTMENT_REMINDER):
        return state in reminders.REMINDABLE
    return state in STILL_TRUE.get(kind, ())


# The states in which each other notice still tells the truth when it is sent.
# A move is still true once the visit is confirmed again; a queue move only
# while the patient is still waiting their turn.
STILL_TRUE = {
    notices.BOOKING_CANCELLATION: ("PATIENT_CANCELLED", "CLINIC_CANCELLED"),
    notices.BOOKING_RESCHEDULED: ("RESCHEDULED", "BOOKED", "CONFIRMED"),
    notices.BOOKING_DISRUPTED: ("DISRUPTED",),
    notices.QUEUE_MOVED: ("BOOKED", "CONFIRMED"),
    notices.EARLY_CALL_INVITE: ("BOOKED", "CONFIRMED"),
}


def invite_closed(appointment: dict[str, Any], now: dt.datetime) -> bool:
    """An invitation that was answered or has run out is not worth sending late (ADR 0022 R4)."""
    if appointment.get("inviteAnswer"):
        return True
    closes = parse_time(appointment.get("inviteExpiresAt"))
    return closes is not None and now >= closes


def came_and_went(kind: str, appointment: Item, now: dt.datetime) -> bool:
    """Whether the time a notice is about has passed, so that sending it can only confuse.

    A reminder put back from the dead letter queue, or the hospital's
    cancellation that the closing job records the day after, says "come" or "do
    not come" about a time that is already gone.
    """
    if kind == notices.APPOINTMENT_REMINDER:
        # A place in the queue can still be taken up until its window ends.
        over = appointment.get("arrivalWindowEnd") or appointment.get("startAt")
    elif kind in (notices.BOOKING_CANCELLATION, notices.BOOKING_DISRUPTED):
        over = appointment.get("endAt") or appointment.get("startAt")
    else:
        return False
    passed = parse_time(over)
    return passed is not None and now >= passed


def permanent(exc: Exception) -> bool:
    if isinstance(exc, smspro.SmsproError):
        return exc.permanent
    return isinstance(exc, ClientError) and exc.response["Error"]["Code"] in PERMANENT


def parse_time(value: object) -> dt.datetime | None:
    if not value:
        return None
    return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))


# ---------------------------------------------------------------- recipients
def recipient_for(profile: Item, channel: str) -> tuple[Item, str | None]:
    """Who a notice goes to, and at what address, read now.

    What is sent about a child goes to their guardian, by text and by email
    (FR-REM-03, ADR 0039). From the day they come of age it goes to them, and
    to the guardian only where the young person has left no address of their
    own: a notice with nowhere to go reaches nobody. A proxy recipient is a
    notification preference, which arrives with the preferences screen; until
    one can be set, there is none to honour.
    """
    field = "email" if channel == "EMAIL" else "phoneE164"
    person = people().person_record(str(profile["personId"]))
    guardian_id = profile.get("guardianPersonId")
    if guardian_id and (guardian_of(profile, person) or not person.get(field)):
        guardian = people().person_record(str(guardian_id))
        return guardian, str(guardian.get(field) or "") or None
    return person, str(person.get(field) or "") or None


def guardian_of(profile: Item, person: Item) -> str | None:
    """Who looks after this patient today, or None for somebody of age."""
    return Guardians(people().repository, clock=booking().now).guardian_of(
        str(profile["tenantId"]), profile, person
    )


def spoken_for(profile: Item, recipient: Item) -> tuple[str, str] | None:
    """The patient's first name and profile, when the notice goes to somebody else."""
    if str(recipient["personId"]) == str(profile["personId"]):
        return None
    person = people().person_record(str(profile["personId"]))
    return str(person.get("givenName") or ""), str(profile["patientProfileId"])


def zone_for(tenant_id: str) -> Any:
    return booking().zone(tenant_id)


def appointment_fee(tenant_id: str, appointment: Item) -> tuple[int, str] | None:
    """The fee this visit was booked at, or None when it has no fee band (atria.data.terms).

    In whole currency units. Nothing here moves money (AD-07).
    """
    found = VisitTerms(booking().repository, tenant_id).fee(appointment)
    return (found["amountMinor"], found["currency"]) if found else None


def compose_for(
    tenant_id: str,
    appointment: Item,
    person: Item,
    kind: str,
    channel: str,
    *,
    child: tuple[str, str] | None = None,
) -> notices.Notice:
    data = booking()
    zone = zone_for(tenant_id)
    clinic = data.clinic(tenant_id, str(appointment["clinicId"]))
    clinician_name = ""
    if appointment.get("clinicianProfileId"):
        clinician = people().clinician(tenant_id, str(appointment["clinicianProfileId"]))
        given = str(clinician.get("givenName") or "")
        family = str(clinician.get("familyName") or "")
        clinician_name = f"{given} {family}".strip()
    return notices.compose(
        kind,
        appointment=appointment,
        clinic_name=str(clinic.get("name") or ""),
        clinician_name=clinician_name,
        language=person.get("preferredLanguage"),
        zone=zone,
        channel=channel,
        app_url=APP_URL,
        fee=appointment_fee(tenant_id, appointment),
        procedure=is_procedure(tenant_id, appointment),
        child=child,
    )


def is_procedure(tenant_id: str, appointment: Item) -> bool:
    """Whether staff placed this visit, so that the patient has yet to say yes (AD-05)."""
    kind = booking().repository.get(
        keys.appointment_type(tenant_id, str(appointment.get("appointmentTypeId")))
    )
    return (kind or {}).get("serviceLine") == "PROCEDURE"


def must_reach(tenant_id: str, kind: str, appointment: Item) -> bool:
    """Whether a patient without this notice may travel for nothing.

    One who cancelled or moved the visit themselves already knows, so they
    are not sent a text the hospital pays for. A visit staff placed is a
    question: a patient who never hears it can never answer it.
    """
    if kind == notices.QUEUE_MOVED:
        return True
    if kind == notices.BOOKING_CONFIRMATION:
        return not appointment.get("sessionId") and is_procedure(tenant_id, appointment)
    if kind not in notices.SMS_WITHOUT_EMAIL:
        return False
    if kind == notices.BOOKING_CANCELLATION:
        return appointment.get("state") == "CLINIC_CANCELLED"
    if kind == notices.BOOKING_RESCHEDULED:
        return bool(appointment.get("rescheduledByRole"))
    return True


# ------------------------------------------------------------------ sending
def send_sms(text: str, recipient: str, *, provider: str, sender_id: str) -> str:
    """Hand one text to its gateway and return the gateway's identifier."""
    if provider == sms.SMSPRO:
        if not sender_id:
            raise RuntimeError("SMSPRO needs the hospital's SMS sender name")
        return smspro.send(recipient, text, sender=sender_id)
    # SNS sends without the hospital's name: a name no network has registered
    # to this AWS account can have the message dropped.
    response = sns().publish(
        PhoneNumber=recipient,
        Message=text,
        MessageAttributes={
            # Transactional, not promotional: an appointment reminder is not
            # marketing, and carriers route the two differently (FR-REM-03).
            "AWS.SNS.SMS.SMSType": {"DataType": "String", "StringValue": "Transactional"},
        },
    )
    return str(response.get("MessageId") or "")


class OverBudgetError(Exception):
    """The tenant's SMS budget for the day has no room for this text."""

    def __init__(self) -> None:
        super().__init__("the day's SMS budget is used up")


def provider_send(notice: notices.Notice, recipient: str, tenant_id: str) -> str:
    """Hand one notice to its provider and return the provider's identifier."""
    if notice.channel == "EMAIL":
        if not SENDER:
            raise RuntimeError("NOTICE_SENDER is not configured")
        # Both parts, so a client that shows only text still reads the notice.
        body = {"Text": {"Data": notice.body, "Charset": "UTF-8"}}
        if notice.html:
            body["Html"] = {"Data": notice.html, "Charset": "UTF-8"}
        request: dict[str, Any] = {
            "FromEmailAddress": formataddr(
                (str(booking().tenant(tenant_id).get("emailSenderName") or SENDER_NAME), SENDER)
            ),
            "Destination": {"ToAddresses": [recipient]},
            "Content": {
                "Simple": {
                    "Subject": {"Data": notice.subject, "Charset": "UTF-8"},
                    "Body": body,
                }
            },
        }
        if CONFIGURATION_SET:
            request["ConfigurationSetName"] = CONFIGURATION_SET
        response = ses().send_email(**request)
        return str(response.get("MessageId") or "")
    tenant = booking().tenant(tenant_id)
    provider = sms.provider_for(recipient, SMS_PROVIDER)
    cost = sms.cost_xaf(notice.body, provider)
    day = booking().now().astimezone(zone_for(tenant_id)).date().isoformat()
    if not messages().reserve_sms(tenant_id, day, cost, cap=sms.daily_cap(tenant)):
        raise OverBudgetError
    try:
        return send_sms(
            notice.body,
            recipient,
            provider=provider,
            sender_id=str(tenant.get("smsSenderId") or ""),
        )
    except Exception:
        messages().release_sms(tenant_id, day, cost)
        raise


# The notices pushed first and texted only if the push is not opened: both send
# the patient to their live ticket, and both are sent while they are waiting.
PUSH_FIRST = (notices.QUEUE_MOVED, notices.EARLY_CALL_INVITE)


def pushed_first(
    job: dict[str, Any], *, message_id: str | None, queued_at: dt.datetime | None
) -> bool:
    """Push a queue notice and arrange its text for later. False: text it now.

    Anything that goes wrong here is a reason to text now, never a reason to
    say nothing.
    """
    if job.get("kind") not in PUSH_FIRST or not message_id:
        return False
    try:
        return _push_and_wait(job, message_id=message_id, queued_at=queued_at)
    except Exception:
        logger.exception(
            "could not push first, texting now", extra={"appointmentId": job.get("appointmentId")}
        )
        return False


def _push_and_wait(job: dict[str, Any], *, message_id: str, queued_at: dt.datetime | None) -> bool:
    data = booking()
    tenant_id, appointment_id = str(job["tenantId"]), str(job["appointmentId"])
    wait = dt.timedelta(minutes=sms.push_wait_minutes(data.tenant(tenant_id)))
    if not wait:
        return False
    appointment = data.appointment(tenant_id, appointment_id)
    kind, now = str(job["kind"]), data.now()
    if not still_worth_sending(kind, str(appointment.get("state") or "")):
        return False
    # An invitation that closes before the wait is over cannot wait.
    if kind == notices.EARLY_CALL_INVITE and invite_closed(appointment, now + wait):
        return False
    profile = data.patient_profile(tenant_id, str(appointment["patientProfileId"]))

    # Marked before the push goes, so a ticket opened at once still counts.
    pushed_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    data.await_ticket_opened(tenant_id, appointment_id, at=pushed_at)
    if not push_notice(job):
        return False

    person, recipient = recipient_for(profile, "SMS")
    logged_at = queued_at or now
    log_id = f"ml-{message_id}"
    messages().scheduled(
        tenant_id=tenant_id,
        notice=compose_for(
            tenant_id,
            appointment,
            person,
            kind,
            "SMS",
            child=spoken_for(profile, person),
        ),
        recipient_person_id=str(person["personId"]),
        recipient=recipient or "",
        appointment_id=appointment_id,
        message_log_id=log_id,
        at=logged_at,
        clinic_id=appointment.get("clinicId"),
    )
    send_later(
        f"text-{message_id}",
        now + wait,
        {
            **job,
            "messageLogId": log_id,
            "loggedAt": logged_at.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "pushedAt": pushed_at,
        },
    )
    return True


def no_longer_needed(job: dict[str, Any]) -> str | None:
    """Why the text behind a push need not go, or None when it must."""
    appointment = booking().appointment(str(job["tenantId"]), str(job["appointmentId"]))
    opened = appointment.get("ticketOpenedAt")
    if opened and str(opened) >= str(job["pushedAt"]):
        return "the patient opened their ticket after the push"
    window = job.get("window")
    if window and window != appointment.get("arrivalWindowStart"):
        return "the queue moved again, and that move has its own notice"
    return None


def send_notice(
    job: dict[str, Any], *, message_id: str | None, queued_at: dt.datetime | None
) -> str:
    """Send one notice, or say why it was not sent, and push it where allowed."""
    if job.get("pushedAt"):
        reason = no_longer_needed(job)
        if reason:
            close_scheduled(
                {
                    "tenantId": job["tenantId"],
                    "sentAt": job.get("loggedAt"),
                    "messageLogId": job.get("messageLogId"),
                },
                reason=reason,
            )
            return "read"
    if already_went(job, message_id=message_id, queued_at=queued_at):
        email_the_reminder(job, message_id=message_id, queued_at=queued_at)
        return "already-sent"
    if not job.get("pushedAt") and pushed_first(job, message_id=message_id, queued_at=queued_at):
        return "pushed"
    outcome = send_on_channel(job, message_id=message_id, queued_at=queued_at)
    if outcome in ("sent", "no-address", "refused", "over-budget") and pushes(job):
        push_notice(job)
    return outcome


def row_of(
    job: dict[str, Any], *, message_id: str | None, queued_at: dt.datetime | None
) -> tuple[str | None, dt.datetime | None]:
    """The log row a job writes to: its identity, and the time it is filed under.

    A reminder carries the identity of the row written when it was scheduled,
    so firing, skipping and failing all land on that same row.
    """
    log_id = job.get("messageLogId") or (f"ml-{message_id}" if message_id else None)
    return log_id, parse_time(job.get("loggedAt")) or queued_at


def already_went(
    job: dict[str, Any], *, message_id: str | None, queued_at: dt.datetime | None
) -> bool:
    """A queue may deliver one job twice; the patient is told once (NFR-REL-03)."""
    log_id, at = row_of(job, message_id=message_id, queued_at=queued_at)
    return bool(log_id and at and messages().went(str(job["tenantId"]), str(log_id), at))


def pushes(job: dict[str, Any]) -> bool:
    """Whether this job is the one that pushes its notice.

    A notice goes out as an email job, and a reminder fires as an SMS whose
    email copy is itself an email job; pushing from the email job alone gives
    each notice one push. A queue move is texted only, so it pushes itself.
    """
    if job.get("kind") in PUSH_FIRST:
        return not job.get("pushedAt")
    return job.get("channel") == "EMAIL"


def push_notice(job: dict[str, Any]) -> int:
    """Push the short (SMS) wording of a notice to the patient. Never raises.

    Returns how many of the patient's browsers took it."""
    try:
        tenant_id = str(job["tenantId"])
        data = booking()
        appointment = data.appointment(tenant_id, str(job["appointmentId"]))
        profile = data.patient_profile(tenant_id, str(appointment["patientProfileId"]))
        kind = str(job["kind"])
        channel = "SMS" if notices.available(kind, "SMS") else "EMAIL"
        # In the browser of whoever is texted: a guardian, for a child.
        person, _address = recipient_for(profile, "SMS")
        child = spoken_for(profile, person)
        notice = compose_for(tenant_id, appointment, person, kind, channel, child=child)
        title = notice.subject or "Atria"
        return push.notify(
            str(person["personId"]),
            title=title,
            body=notice.body[:240],
            url=f"/visits/{appointment['appointmentId']}" + (f"?for={child[1]}" if child else ""),
        )
    except Exception:
        logger.exception(
            "the push could not be sent", extra={"appointmentId": job.get("appointmentId")}
        )
        return 0


def send_on_channel(
    job: dict[str, Any], *, message_id: str | None, queued_at: dt.datetime | None
) -> str:
    """Send one notice on its channel, or say why it was not sent."""
    tenant_id = str(job["tenantId"])
    appointment_id = str(job["appointmentId"])
    kind = str(job["kind"])
    channel = str(job.get("channel") or "EMAIL")
    log_id, log_at = row_of(job, message_id=message_id, queued_at=queued_at)
    reminder_id = job.get("reminderId")

    data = booking()
    appointment = data.appointment(tenant_id, appointment_id)
    state = str(appointment.get("state") or "")
    late = came_and_went(kind, appointment, data.now())
    if (
        late
        or not still_worth_sending(kind, state)
        or (kind == notices.EARLY_CALL_INVITE and invite_closed(appointment, data.now()))
    ):
        # FR-REM-02: the record moved on, so nothing is sent and the skip is
        # logged. A reminder already has a row, which is closed as CANCELLED.
        logger.info(
            "notice skipped, the appointment moved on",
            extra={"appointmentId": appointment_id, "kind": kind, "state": state},
        )
        if job.get("messageLogId"):
            close_scheduled(
                {"tenantId": tenant_id, "sentAt": job.get("loggedAt"), "messageLogId": log_id},
                reason="its time had already passed" if late else f"the appointment is {state}",
            )
        return "skipped"

    profile = data.patient_profile(tenant_id, str(appointment["patientProfileId"]))
    person, recipient = recipient_for(profile, channel)
    child = spoken_for(profile, person)
    notice = compose_for(tenant_id, appointment, person, kind, channel, child=child)

    if recipient is None and channel == "EMAIL" and must_reach(tenant_id, kind, appointment):
        # No email address, so the same news goes to their phone.
        return send_on_channel(
            {**job, "channel": "SMS"}, message_id=message_id, queued_at=queued_at
        )

    if recipient is None:
        # FR-MSG-01 sends an email where the patient has one. Having none is
        # not a failure. A reminder already has a row, and it is closed rather
        # than left SCHEDULED for ever; and a notice that must arrive leaves a
        # failed row, so the desk finds it in Messages and phones.
        logger.info(
            "no address for that channel",
            extra={"appointmentId": appointment_id, "channel": channel},
        )
        if job.get("messageLogId") or must_reach(tenant_id, kind, appointment):
            log = messages().scheduled(
                tenant_id=tenant_id,
                notice=notice,
                recipient_person_id=str(person["personId"]),
                recipient="",
                appointment_id=appointment_id,
                message_log_id=log_id,
                at=log_at,
                reminder_id=reminder_id,
                clinic_id=appointment.get("clinicId"),
            )
            messages().failed(log, reason=f"no {channel.lower()} address at send time")
        email_the_reminder(job, message_id=message_id, queued_at=queued_at)
        return "no-address"

    # Logged before the provider is called, so a send that vanishes leaves a
    # record behind rather than nothing at all.
    log = messages().scheduled(
        tenant_id=tenant_id,
        notice=notice,
        recipient_person_id=str(person["personId"]),
        recipient=recipient,
        appointment_id=appointment_id,
        message_log_id=log_id,
        at=log_at,
        reminder_id=reminder_id,
        clinic_id=appointment.get("clinicId"),
    )
    try:
        provider_id = provider_send(notice, recipient, tenant_id)
    except OverBudgetError as exc:
        # Listed with the failures, so the desk phones. Not retried: the budget
        # is no bigger in a minute, and tomorrow the notice is stale.
        messages().failed(log, reason=str(exc))
        logger.warning(
            "SMS budget used up", extra={"tenantId": tenant_id, "appointmentId": appointment_id}
        )
        email_the_reminder(job, message_id=message_id, queued_at=queued_at)
        return "over-budget"
    except Exception as exc:
        messages().failed(log, reason=f"{type(exc).__name__}: {exc}")
        if permanent(exc):
            logger.warning(
                "notice refused by the provider, not retried",
                extra={"appointmentId": appointment_id, "kind": kind, "channel": channel},
            )
            email_the_reminder(job, message_id=message_id, queued_at=queued_at)
            return "refused"
        # The text is tried again, and its email does not wait for it: a gateway
        # that is down all day must not cost the patient both. The email's own
        # row keeps it from going twice.
        email_the_reminder(job, message_id=message_id, queued_at=queued_at)
        raise

    messages().sent(log, provider_message_id=provider_id)
    email_the_reminder(job, message_id=message_id, queued_at=queued_at)
    logger.info(
        "notice sent",
        extra={
            "appointmentId": appointment_id,
            "kind": kind,
            "channel": channel,
            "messageLogId": log["messageLogId"],
        },
    )
    return "sent"


def email_the_reminder(
    job: dict[str, Any], *, message_id: str | None, queued_at: dt.datetime | None
) -> None:
    """Send a fired reminder's email copy, once its SMS has gone or cannot go (2026-09-29).

    Only a reminder that fired from its schedule has one, and the copy has a
    log row of its own, beside the SMS's. It never fails the job: a retry
    would send the SMS a second time, so a failed email is left as its FAILED
    row, and a patient with no email address simply gets the SMS alone.
    """
    if job.get("kind") != notices.APPOINTMENT_REMINDER or job.get("channel") != "SMS":
        return
    if not job.get("reminderId") or not job.get("messageLogId"):
        return
    copy = {**job, "channel": "EMAIL", "messageLogId": f"{job['messageLogId']}-email"}
    try:
        send_notice(copy, message_id=message_id, queued_at=queued_at)
    except Exception:
        logger.exception(
            "the reminder email could not be sent",
            extra={"appointmentId": job.get("appointmentId")},
        )


# ---------------------------------------------------------------- reminders
def schedule_reminder(job: dict[str, Any], *, queued_at: dt.datetime | None) -> str:
    """Arrange the reminders for a new booking, or confirm by SMS if it is too late.

    Every step is safe to repeat. A schedule's name is derived from the
    appointment, so a retry cannot create a second one, and the log row's
    identity comes from that name and from when this job was first queued.
    """
    tenant_id = str(job["tenantId"])
    appointment_id = str(job["appointmentId"])
    data = booking()
    appointment = data.appointment(tenant_id, appointment_id)
    if str(appointment.get("state")) not in reminders.REMINDABLE:
        logger.info(
            "no reminder, the appointment moved on", extra={"appointmentId": appointment_id}
        )
        return "skipped"

    start = parse_time(appointment["startAt"])
    if start is None:  # pragma: no cover  every appointment has a start
        return "skipped"
    zone = zone_for(tenant_id)
    tenant = data.tenant(tenant_id)
    logged_at = queued_at or data.now()
    decided = reminders.plan(start, now=data.now(), zone=zone, lead=reminders.lead_for(tenant))

    kind = notices.BOOKING_RESCHEDULED if job.get("moved") else notices.BOOKING_CONFIRMATION
    if decided.send_now and (job.get("told") or told_by_text(kind, tenant_id, appointment)):
        # The patient has just been texted this very time: one text for one
        # piece of news (ADR 0024).
        outcome = "told"
    elif decided.send_now:
        # FR-REM-06: too close for a reminder, so the confirmation goes by SMS
        # now instead of a reminder later. A move says that it is one.
        outcome = send_notice(
            {**job, "kind": kind, "channel": "SMS"},
            message_id=f"now-{appointment_id}",
            queued_at=queued_at,
        )
    else:
        arrange(
            tenant_id,
            appointment,
            name=reminders.schedule_name(appointment_id),
            fire_at=decided.fire_at,
            logged_at=logged_at,
        )
        outcome = "scheduled"

    # FR-ADM-03: the tenant's second reminder, while its time is still to come.
    second = reminders.second_lead_for(tenant)
    if second is not None:
        when = reminders.fire_at(start, zone=zone, lead=second)
        if when > data.now():
            arrange(
                tenant_id,
                appointment,
                name=reminders.second_schedule_name(appointment_id),
                fire_at=when,
                logged_at=logged_at,
                second=True,
            )
    return outcome


def told_by_text(kind: str, tenant_id: str, appointment: Item) -> bool:
    """Whether the notice of this change went as a text, for want of an email address."""
    if not must_reach(tenant_id, kind, appointment):
        return False
    profile = booking().patient_profile(tenant_id, str(appointment["patientProfileId"]))
    _person, address = recipient_for(profile, "EMAIL")
    return address is None


def send_later(name: str, when: dt.datetime, job: dict[str, Any]) -> None:
    """Put one job back on the outbox at a time, in its own group.

    The name makes it safe to repeat: a second schedule of the same name is
    the retry of the job that made the first."""
    target: dict[str, Any] = {
        "Arn": OUTBOX_QUEUE_ARN,
        "RoleArn": SCHEDULER_ROLE_ARN,
        "Input": json.dumps(job, separators=(",", ":")),
        "SqsParameters": {"MessageGroupId": group_of(job)},
        "RetryPolicy": {
            "MaximumEventAgeInSeconds": int(REMINDER_MAX_AGE.total_seconds()),
            "MaximumRetryAttempts": 10,
        },
    }
    if REMINDER_FAILURES_ARN:
        target["DeadLetterConfig"] = {"Arn": REMINDER_FAILURES_ARN}
    try:
        scheduler().create_schedule(
            Name=name,
            GroupName=SCHEDULE_GROUP,
            ScheduleExpression=reminders.at_expression(when),
            ScheduleExpressionTimezone="UTC",
            FlexibleTimeWindow={"Mode": "OFF"},
            # A one-time schedule removes itself once it has fired.
            ActionAfterCompletion="DELETE",
            Target=target,
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConflictException":
            raise
        # Already created by an earlier attempt of this same job.


def arrange(
    tenant_id: str,
    appointment: Item,
    *,
    name: str,
    fire_at: dt.datetime,
    logged_at: dt.datetime,
    second: bool = False,
) -> None:
    """Log one reminder as SCHEDULED, create its one-time schedule, and keep its
    reference on the appointment."""
    appointment_id = str(appointment["appointmentId"])
    log_id = f"ml-{name}"
    profile = booking().patient_profile(tenant_id, str(appointment["patientProfileId"]))
    person, recipient = recipient_for(profile, "SMS")
    notice = compose_for(tenant_id, appointment, person, notices.APPOINTMENT_REMINDER, "SMS")
    messages().scheduled(
        tenant_id=tenant_id,
        notice=notice,
        recipient_person_id=str(person["personId"]),
        # The number is read again when the reminder fires; this one is only
        # what was on file when it was scheduled.
        recipient=recipient or "",
        appointment_id=appointment_id,
        message_log_id=log_id,
        at=logged_at,
        reminder_id=name,
        clinic_id=appointment.get("clinicId"),
    )

    body = {
        "kind": notices.APPOINTMENT_REMINDER,
        "channel": "SMS",
        "tenantId": tenant_id,
        "appointmentId": appointment_id,
        "reminderId": name,
        "messageLogId": log_id,
        "loggedAt": logged_at.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    send_later(name, fire_at, body)

    # FR-REM-01: the reference is stored on the appointment. Setting the same
    # values again on a retry is harmless, and the state is untouched, so the
    # change stream sees nothing it owes a notice for.
    booking().record_reminder(
        tenant_id,
        appointment_id,
        schedule=name,
        fire_at=fire_at,
        message_log_id=log_id,
        logged_at=body["loggedAt"],
        second=second,
    )
    logger.info(
        "reminder scheduled",
        extra={"appointmentId": appointment_id, "fireAt": body["loggedAt"], "schedule": name},
    )


def close_scheduled(log: Item, *, reason: str) -> None:
    """Mark a scheduled message CANCELLED, unless it has already gone.

    A reminder sent before the cancellation keeps its SENT row: the patient did
    receive it, and the log is a record of what happened, not of what now
    would.
    """
    if not log.get("sentAt") or not log.get("messageLogId"):
        return
    with contextlib.suppress(Conflict):
        messages().cancelled(log, reason=reason, expect=SCHEDULED)


def cancel_reminder(job: dict[str, Any]) -> str:
    """Remove a cancelled appointment's reminders, and log that they will not go.

    FR-VIS-04. A reminder that was never scheduled, because the booking came
    inside the lead time, there is no second one, or it has already fired, is
    not an error: there is simply nothing to remove.
    """
    tenant_id = str(job["tenantId"])
    appointment_id = str(job["appointmentId"])
    appointment = booking().appointment(tenant_id, appointment_id)
    for prefix, default in (
        ("reminder", reminders.schedule_name(appointment_id)),
        ("secondReminder", reminders.second_schedule_name(appointment_id)),
    ):
        name = str(appointment.get(f"{prefix}Schedule") or default)
        try:
            scheduler().delete_schedule(Name=name, GroupName=SCHEDULE_GROUP)
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ResourceNotFoundException":
                raise
        close_scheduled(
            {
                "tenantId": tenant_id,
                "sentAt": appointment.get(f"{prefix}LoggedAt"),
                "messageLogId": appointment.get(f"{prefix}LogId"),
            },
            reason="the appointment was cancelled before the reminder was due",
        )
        logger.info("reminder cancelled", extra={"appointmentId": appointment_id, "schedule": name})
    return "cancelled"


# ------------------------------------------------------- a doctor's own hours
def wait_to_tell(job: dict[str, Any]) -> str:
    """Hold a change back for a while, in case more are being made (ADR 0040)."""
    now = booking().now()
    tenant = booking().tenant(str(job["tenantId"]))
    wait = dt.timedelta(minutes=schedule_notice.wait_minutes(tenant))
    send_later(f"hours-{job['changeId']}", now + wait, {**job, "kind": schedule_notice.TELL})
    return "waiting"


def tell_the_doctor(job: dict[str, Any]) -> str:
    """One email for every change not told yet, once the last of them has waited.

    Each change comes back here after its own wait, and only the latest sends.
    Never a text: the doctor also reads it in Atria, and a text is paid for.
    """
    tenant_id, clinician_id = str(job["tenantId"]), str(job["clinicianProfileId"])
    store = Availability(booking().repository)
    waiting = [c for c in store.changes(tenant_id, clinician_id) if not c.get("toldAt")]
    if not waiting or all(c["changeId"] != job["changeId"] for c in waiting):
        return "already-sent"
    if waiting[-1]["changeId"] != job["changeId"]:
        return "later"

    entries = schedule_notice.settle(waiting)
    membership = booking().repository.require(
        keys.staff_membership(tenant_id, clinician_id), what="clinician"
    )
    person = people().person_record(str(membership["personId"]))
    recipient = str(person.get("email") or "")
    works_here = str(membership.get("status") or "ACTIVE") in ("ACTIVE", "INVITED")
    outcome = "nothing-left"
    if entries and works_here and recipient:
        outcome = email_the_doctor(job, entries, person=person, recipient=recipient)
    elif entries:
        outcome = "no-address"
    told_at = rules.instant(booking().now())
    for change in waiting:
        store.mark_change(change, toldAt=told_at, outcome=outcome)
    logger.info(
        "change of hours told",
        extra={"clinicianProfileId": clinician_id, "changes": len(waiting), "outcome": outcome},
    )
    return outcome


def email_the_doctor(
    job: dict[str, Any], entries: list[Item], *, person: Item, recipient: str
) -> str:
    data, tenant_id = booking(), str(job["tenantId"])
    # The change it is named after makes a second attempt land on the same row.
    log_id, logged_at = f"ml-{job['changeId']}", parse_time(job["at"]) or data.now()
    if messages().went(tenant_id, log_id, logged_at):
        return "sent"
    clinic_id = str(entries[-1]["clinicId"])
    names = {}
    for actor in {str(e["byPersonId"]) for e in entries}:
        found = data.repository.get(keys.person(actor)) or {}
        names[actor] = f"{found.get('givenName') or ''} {found.get('familyName') or ''}".strip()
    notice = schedule_notice.compose(
        entries,
        names=names,
        clinic_name=str(data.clinic(tenant_id, clinic_id).get("name") or ""),
        since=logged_at.astimezone(zone_for(tenant_id)).date().isoformat(),
        language=person.get("preferredLanguage"),
        app_url=APP_URL,
    )
    log = messages().scheduled(
        tenant_id=tenant_id,
        notice=notice,
        recipient_person_id=str(person["personId"]),
        recipient=recipient,
        appointment_id=None,
        message_log_id=log_id,
        at=logged_at,
        clinic_id=clinic_id,
    )
    try:
        provider_id = provider_send(notice, recipient, tenant_id)
    except Exception as exc:
        messages().failed(log, reason=f"{type(exc).__name__}: {exc}")
        if permanent(exc):
            return "refused"
        raise
    messages().sent(log, provider_message_id=provider_id)
    return "sent"


def deliver(
    job: dict[str, Any], *, message_id: str | None = None, queued_at: dt.datetime | None = None
) -> str:
    """Do what one outbox job asks.

    `message_id` and `queued_at` come from the queue and are the same on every
    redelivery of one message, which is what lets a retry land on the log row
    the first attempt wrote rather than adding another.
    """
    kind = str(job.get("kind"))
    if kind == reminders.SCHEDULE:
        return schedule_reminder(job, queued_at=queued_at)
    if kind == reminders.CANCEL:
        return cancel_reminder(job)
    if kind == schedule_notice.SAVED:
        return wait_to_tell(job)
    if kind == schedule_notice.TELL:
        return tell_the_doctor(job)
    return send_notice(job, message_id=message_id, queued_at=queued_at)


def queued_at(record: dict[str, Any]) -> dt.datetime | None:
    """When the queue first accepted this message, which redelivery keeps."""
    stamp = (record.get("attributes") or {}).get("SentTimestamp")
    if not stamp:
        return None
    return dt.datetime.fromtimestamp(int(stamp) / 1000, tz=dt.UTC)


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Handle every job in the batch, reporting the ones that could not be done.

    A failure is returned per message rather than raised for the batch, so one
    bad job is retried and parked on its own and the rest still go out.
    """
    failures: list[dict[str, str]] = []
    for record in event.get("Records", []):
        identifier = str(record.get("messageId"))
        try:
            deliver(
                json.loads(str(record.get("body") or "{}")),
                message_id=identifier,
                queued_at=queued_at(record),
            )
        except Exception:
            logger.exception("could not handle an outbox job", extra={"messageId": identifier})
            failures.append({"itemIdentifier": identifier})
    return {"batchItemFailures": failures}
