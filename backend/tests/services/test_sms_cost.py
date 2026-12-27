"""What a hospital pays for texts: one per piece of news, within a daily budget,
through the cheaper gateway where it reaches, and none where the app was opened.

Verifies ADR 0024.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json

import pytest
import test_reminder_jobs as jobs
from test_reminder_jobs import (
    NOW,
    PATIENT,
    QUEUED_MS,
    SOON,
    TENANT,
    put_appointment,
    run,
    world,  # noqa: F401  the fixture
)

from atria.core import notices, sms
from atria.data import keys
from atria.data.booking import Booking
from atria.data.messages import CANCELLED, DELIVERED, FAILED, SCHEDULED, SENT, Messages
from atria.services.booking import queue as queue_service
from atria.services.notify import outbox, sender, smspro, smspro_reports, status

pytestmark = pytest.mark.usefixtures("table")

TICKET = keys.appointment(TENANT, "a-1")
MTN = "+237670000001"


def stream(old: dict | None, new: dict, event_id: str) -> dict:
    def image(item: dict) -> dict:
        return {k: {"S": str(v)} for k, v in item.items() if v is not None}

    change = {"NewImage": image(new)}
    if old is not None:
        change["OldImage"] = image(old)
    return {"eventID": event_id, "dynamodb": change}


def deliver(old: dict | None, new: dict, event_id: str) -> None:
    """One table change, through the outbox and then the sender."""
    for n, job in enumerate(outbox.jobs_due(stream(old, new, event_id))):
        done = sender.handler(
            {
                "Records": [
                    {
                        "messageId": f"{event_id}-{n}",
                        "attributes": {"SentTimestamp": QUEUED_MS},
                        "body": json.dumps(job),
                    }
                ]
            },
            None,
        )
        assert done == {"batchItemFailures": []}


@pytest.fixture
def ticket(world, monkeypatch):  # noqa: F811
    repository, clinician, fakes = world
    monkeypatch.setattr(sender.push, "notify", lambda *a, **k: 0)
    put_appointment(repository, clinician, start=SOON)
    repository.update_existing(
        TICKET,
        set_values={
            "sessionId": "se-1",
            "position": 12,
            "arrivalWindowStart": SOON,
            "arrivalWindowEnd": "2026-03-01T20:30:00Z",
        },
        what="appointment",
    )
    return repository, fakes


def move(repository, start: str, event_id: str = "e-move") -> None:
    was = repository.get(TICKET)
    now = repository.update_existing(
        TICKET, set_values={"arrivalWindowStart": start, "startAt": start}, what="appointment"
    )
    deliver(was, now, event_id)


def rows(repository) -> list[dict]:
    return Messages(repository).for_day(TENANT, "2026-03-01")


def set_tenant(repository, **values) -> None:
    repository.update_existing(keys.tenant(TENANT), set_values=values, what="tenant")


class TestOneTextPerPieceOfNews:
    def test_a_queue_move_on_the_day_sends_one_text_not_two(self, ticket):
        repository, fakes = ticket
        move(repository, "2026-03-01T18:30:00Z", "e-1")
        move(repository, "2026-03-01T17:45:00Z", "e-2")
        texts = [p["Message"] for p in fakes["sns"].published]
        assert len(texts) == 2
        assert all("la file a bouge" in text for text in texts)

    def test_a_place_taken_on_the_day_is_still_confirmed_by_text(self, ticket):
        repository, fakes = ticket
        deliver(None, repository.get(TICKET), "e-1")
        assert ["dans la file" in p["Message"] for p in fakes["sns"].published] == [True]

    def test_a_queue_move_days_ahead_still_moves_the_reminder(self, ticket):
        repository, fakes = ticket
        move(repository, "2026-03-04T09:00:00Z")
        assert list(fakes["scheduler"].schedules) == ["reminder-a-1"]


class TestSegments:
    @pytest.mark.parametrize(
        ("text", "expected"),
        [
            ("a" * 160, 1),
            ("a" * 161, 2),
            ("a" * 306, 2),
            ("a" * 307, 3),
            ("é" * 160, 1),  # in the GSM alphabet
            ("€" * 80, 1),  # two places each
            ("€" * 81, 2),
            ("ê" * 70, 1),  # not in it: 70 to a segment
            ("ê" * 71, 2),
        ],
    )
    def test_a_text_is_counted_as_it_is_billed(self, text, expected):
        assert sms.segments(text) == expected


class TestDailyBudget:
    def test_a_text_past_the_budget_is_not_sent_and_is_listed_to_phone(self, ticket):
        repository, fakes = ticket
        set_tenant(repository, smsDailyCapXaf=sms.PRICE_XAF[sms.SNS])
        move(repository, "2026-03-01T18:30:00Z", "e-1")
        move(repository, "2026-03-01T17:45:00Z", "e-2")
        assert len(fakes["sns"].published) == 1
        states = {r["deliveryState"]: r.get("failureReason") for r in rows(repository)}
        assert states == {SENT: None, FAILED: "the day's SMS budget is used up"}

    def test_a_text_the_provider_refused_costs_nothing(self, ticket, monkeypatch):
        repository, _fakes = ticket
        refusing = jobs.FakeSns(fail=jobs.client_error("OptedOut", "Publish"))
        monkeypatch.setattr(sender, "_sns", refusing)
        move(repository, "2026-03-01T18:30:00Z")
        assert repository.get(keys.sms_spend(TENANT, "2026-03-01"))["spentXaf"] == 0

    def test_a_reminder_over_budget_still_goes_by_email(self, world, monkeypatch):  # noqa: F811
        repository, clinician, fakes = world
        put_appointment(repository, clinician)
        run("SCHEDULE_REMINDER")
        set_tenant(repository, smsDailyCapXaf=1)
        jobs.fire(fakes)
        assert fakes["sns"].published == []
        assert len(fakes["ses"].sent) == 1

    def test_the_day_is_the_hospitals_own(self, ticket, monkeypatch):
        repository, _fakes = ticket
        late = dt.datetime(2026, 3, 1, 23, 30, tzinfo=dt.UTC)  # 00:30 on the 2nd in Douala
        monkeypatch.setattr(sender, "_booking", Booking(repository, clock=lambda: late))
        move(repository, "2026-03-02T08:00:00Z")
        assert repository.get(keys.sms_spend(TENANT, "2026-03-02"))["spentXaf"] == 173


class TestPushFirst:
    @pytest.fixture
    def pushed(self, ticket, monkeypatch):
        repository, fakes = ticket
        sent: list[str] = []
        monkeypatch.setattr(sender.push, "notify", lambda *a, **k: sent.append(str(k["body"])) or 1)
        return repository, fakes, sent

    def fire(self, fakes) -> None:
        (name,) = [n for n in fakes["scheduler"].schedules if n.startswith("text-")]
        schedule = fakes["scheduler"].schedules.pop(name)
        record = {"messageId": "m-later", "attributes": {}, "body": schedule["Target"]["Input"]}
        assert sender.handler({"Records": [record]}, None) == {"batchItemFailures": []}

    def test_a_queue_move_is_pushed_and_its_text_waits(self, pushed):
        repository, fakes, sent = pushed
        move(repository, "2026-03-01T18:30:00Z")
        assert len(sent) == 1
        assert fakes["sns"].published == []
        (schedule,) = fakes["scheduler"].schedules.values()
        assert schedule["ScheduleExpression"] == "at(2026-03-01T09:03:00)"
        assert [r["deliveryState"] for r in rows(repository)] == [SCHEDULED]

    def test_a_ticket_left_unopened_is_texted_and_not_pushed_again(self, pushed):
        repository, fakes, sent = pushed
        move(repository, "2026-03-01T18:30:00Z")
        self.fire(fakes)
        assert len(fakes["sns"].published) == 1
        assert len(sent) == 1
        assert [r["deliveryState"] for r in rows(repository)] == [SENT]

    def test_a_ticket_opened_after_the_push_is_not_texted(self, pushed):
        repository, fakes, _sent = pushed
        move(repository, "2026-03-01T18:30:00Z")
        Booking(repository, clock=lambda: NOW).ticket_opened(TENANT, "a-1")
        self.fire(fakes)
        assert fakes["sns"].published == []
        assert [r["deliveryState"] for r in rows(repository)] == [CANCELLED]

    def test_a_ticket_opened_before_the_push_does_not_count(self, pushed):
        repository, fakes, _sent = pushed
        before = NOW - dt.timedelta(minutes=5)
        Booking(repository, clock=lambda: before).ticket_opened(TENANT, "a-1")
        move(repository, "2026-03-01T18:30:00Z")
        self.fire(fakes)
        assert len(fakes["sns"].published) == 1

    def test_a_push_nobody_took_is_texted_at_once(self, ticket):
        repository, fakes = ticket
        move(repository, "2026-03-01T18:30:00Z")
        assert len(fakes["sns"].published) == 1
        assert fakes["scheduler"].schedules == {}

    def test_a_schedule_that_cannot_be_made_texts_at_once(self, pushed, monkeypatch):
        repository, fakes, _sent = pushed

        def refuse(**_kwargs):
            raise jobs.client_error("ThrottlingException", "CreateSchedule")

        monkeypatch.setattr(fakes["scheduler"], "create_schedule", refuse)
        move(repository, "2026-03-01T18:30:00Z")
        assert len(fakes["sns"].published) == 1

    def test_a_guardian_is_pushed_first_and_texted_if_they_do_not_look(self, pushed, monkeypatch):
        repository, fakes, _sent = pushed
        told: list[str] = []
        monkeypatch.setattr(sender.push, "notify", lambda who, **_k: told.append(str(who)) or 1)
        repository.update_existing(
            keys.patient_profile(TENANT, PATIENT),
            set_values={"guardianPersonId": jobs.GUARDIAN},
            what="patient",
        )
        move(repository, "2026-03-01T18:30:00Z")
        assert told == [jobs.GUARDIAN]
        assert fakes["sns"].published == []
        self.fire(fakes)
        assert [p["PhoneNumber"] for p in fakes["sns"].published] == ["+237600000099"]

    def test_the_hospital_may_text_at_once(self, pushed):
        repository, fakes, _sent = pushed
        set_tenant(repository, smsAfterPushMinutes=0)
        move(repository, "2026-03-01T18:30:00Z")
        assert len(fakes["sns"].published) == 1

    @pytest.mark.parametrize(("closes", "texts"), [("09:02:00", 1), ("09:20:00", 0)])
    def test_an_invitation_about_to_close_is_not_kept_waiting(self, pushed, closes, texts):
        repository, fakes, _sent = pushed
        was = repository.get(TICKET)
        now = repository.update_existing(
            TICKET,
            set_values={
                "inviteSentAt": "2026-03-01T08:59:00Z",
                "inviteExpiresAt": f"2026-03-01T{closes}Z",
            },
            what="appointment",
        )
        deliver(was, now, "e-invite")
        assert len(fakes["sns"].published) == texts

    def test_only_the_patients_own_look_answers_a_push(self, pushed, monkeypatch):
        repository, _fakes, _sent = pushed
        opened: list[str] = []
        monkeypatch.setattr(queue_service, "booking", lambda: Booking(repository))
        monkeypatch.setattr(Booking, "ticket_opened", lambda _s, _t, a: opened.append(a))
        from atria.core.principal import Principal

        asked = {"pathParameters": {"id": "a-1"}}
        event = {**asked, "queryStringParameters": {"opened": "1"}}
        repository.update_existing(
            TICKET, set_values={"ticketAwaitedAt": "2026-03-01T09:00:00Z"}, what="appointment"
        )

        class Stop(Exception):  # noqa: N818  only ends the call early
            pass

        def stop():
            raise Stop

        monkeypatch.setattr(queue_service, "sessions", stop)
        desk = Principal(
            person_id="p-desk", tenant_id=TENANT, roles=("RECEPTIONIST",), clinic_id=jobs.DOUALA
        )
        patient = Principal(
            person_id=jobs.PERSON, tenant_id=TENANT, roles=("PATIENT",), patient_profile_id=PATIENT
        )
        # A page left open asks again by itself; nobody may be looking at it.
        for caller, request, expected in (
            (desk, event, []),
            (patient, asked, []),
            (patient, event, ["a-1"]),
        ):
            with pytest.raises(Stop):
                queue_service.ticket_outlook(caller, request)
            assert opened == expected


class FakeResponse:
    def __init__(self, status_code: int, body: object) -> None:
        self.status = status_code
        self._body = json.dumps(body).encode()

    def read(self, _limit: int) -> bytes:
        return self._body


@pytest.fixture
def gateway(monkeypatch):
    """SMSPRO, answering what the test tells it to."""
    calls: list[dict] = []
    answer = {"status": 201, "body": {"success": True, "message_id": "sp-1", "segments": 1}}

    class Connection:
        def __init__(self, host, timeout) -> None:
            assert host == "v2.smspro.cm"

        def request(self, method, path, body, headers):
            calls.append({"method": method, "path": path, "headers": headers, **json.loads(body)})

        def getresponse(self):
            return FakeResponse(answer["status"], answer["body"])

        def close(self):
            pass

    monkeypatch.setattr(smspro.http.client, "HTTPSConnection", Connection)
    monkeypatch.setattr(sender, "SMS_PROVIDER", sms.SMSPRO)
    smspro.use(smspro.Credentials("key-for-tests", "hook-for-tests"))
    yield calls, answer
    smspro.use(None)


@pytest.fixture
def on_mtn(ticket):
    repository, fakes = ticket
    set_tenant(repository, smsSenderId="HOSPITAL")
    repository.update_existing(
        keys.person(jobs.PERSON), set_values={"phoneE164": MTN}, what="person"
    )
    return repository, fakes


class TestSmspro:
    def test_a_text_goes_out_under_the_hospitals_name_at_the_gateways_price(self, on_mtn, gateway):
        repository, fakes = on_mtn
        calls, _answer = gateway
        move(repository, "2026-03-01T18:30:00Z")
        assert fakes["sns"].published == []
        (call,) = calls
        assert (call["path"], call["to"], call["from"]) == ("/api/v1/messages", MTN, "HOSPITAL")
        assert call["headers"]["Authorization"] == "Bearer key-for-tests"
        assert repository.get(keys.sms_spend(TENANT, "2026-03-01"))["spentXaf"] == 13

    @pytest.mark.parametrize(
        ("phone", "provider"),
        [
            ("+237670000001", sms.SMSPRO),
            ("+237654000001", sms.SMSPRO),
            ("+237699000001", sms.SMSPRO),
            ("+237685000001", sms.SMSPRO),
            ("+237620000001", sms.SNS),  # Camtel
            ("+237660000001", sms.SNS),  # Nexttel
            ("+33612345678", sms.SNS),
        ],
    )
    def test_a_number_it_does_not_reach_goes_by_sns(self, phone, provider):
        assert sms.provider_for(phone, sms.SMSPRO) == provider
        assert sms.provider_for(phone, sms.SNS) == sms.SNS

    @pytest.mark.parametrize(
        ("code", "retried"), [(400, 0), (422, 0), (401, 1), (402, 1), (404, 1), (429, 1), (500, 1)]
    )
    def test_only_a_refusal_of_the_message_itself_is_not_retried(
        self, on_mtn, gateway, code, retried
    ):
        repository, _fakes = on_mtn
        _calls, answer = gateway
        answer.update(status=code, body={"error_code": "some_code", "message": MTN})
        done = run("QUEUE_MOVED")
        assert len(done["batchItemFailures"]) == retried
        (row,) = rows(repository)
        assert row["deliveryState"] == FAILED
        # What the gateway said about the number is not copied into the log.
        assert row["failureReason"] == f"SmsproError: SMSPRO answered {code} some_code"
        assert repository.get(keys.sms_spend(TENANT, "2026-03-01"))["spentXaf"] == 0


class TestSmsproReports:
    def report(self, body: dict, *, secret: str = "hook-for-tests") -> dict:  # noqa: S107
        raw = json.dumps(body)
        signature = hmac.new(secret.encode(), raw.encode(), hashlib.sha256).hexdigest()
        return smspro_reports.handler({"body": raw, "headers": {"X-Signature": signature}}, None)

    @pytest.fixture
    def texted(self, on_mtn, gateway, monkeypatch):
        repository, _fakes = on_mtn
        monkeypatch.setattr(status, "_messages", Messages(repository, clock=lambda: NOW))
        run("QUEUE_MOVED")
        return repository

    @pytest.mark.parametrize(
        ("event", "state"),
        [("message.delivered", DELIVERED), ("message.failed", FAILED), ("message.sent", SENT)],
    )
    def test_a_signed_report_settles_the_row(self, texted, event, state):
        answer = self.report({"event": event, "message_id": "sp-1", "error_code": "routing_error"})
        assert answer["statusCode"] == 200
        assert [r["deliveryState"] for r in rows(texted)] == [state]

    def test_a_report_with_the_wrong_signature_changes_nothing(self, texted):
        body = {"event": "message.failed", "message_id": "sp-1"}
        assert self.report(body, secret="guess")["statusCode"] == 403  # noqa: S106
        assert [r["deliveryState"] for r in rows(texted)] == [SENT]

    def test_a_report_that_beat_the_sender_is_kept_for_it(self, on_mtn, gateway, monkeypatch):
        """SMSPRO is not known to tell twice, so what it said first must not be lost."""
        repository, _fakes = on_mtn
        monkeypatch.setattr(status, "_messages", Messages(repository, clock=lambda: NOW))
        early = {"event": "message.failed", "message_id": "sp-1", "error_code": "routing_error"}
        assert self.report(early)["statusCode"] == 200
        run("QUEUE_MOVED")
        (row,) = rows(repository)
        assert (row["deliveryState"], row["failureReason"]) == (FAILED, "routing_error")

    def test_a_report_about_an_unknown_message_is_accepted_and_dropped(self, texted):
        assert self.report({"event": "message.failed", "message_id": "x"})["statusCode"] == 200

    def test_a_signed_body_that_is_not_json_is_refused(self, gateway):
        signature = hmac.new(b"hook-for-tests", b"{", hashlib.sha256).hexdigest()
        event = {"body": "{", "headers": {"X-Signature": signature}}
        assert smspro_reports.handler(event, None)["statusCode"] == 400


def test_a_name_with_an_accent_costs_one_text_and_not_three():
    typed = (
        "Atria: RDV confirme, H\u00f4pital de l\u2019Unit\u00e9, Dr Fran\u00e7ois. Ref APT-1."
        + "a" * 60
    )
    sent = sms.plain_letters(typed)
    assert (sms.segments(typed), sms.segments(sent)) == (2, 1)
    # The accents the SMS alphabet has are kept as typed.
    assert "Hopital de l'Unit\u00e9, Dr Francois" in sent


def test_the_segment_the_wording_is_held_to_is_the_one_billed():
    assert sms.segments("a" * notices.SMS_SEGMENT) == 1
