"""One check per payment, and the desk's list of those no check could settle (ADR 0035)."""

from __future__ import annotations

import datetime as dt
import json
import time
from types import SimpleNamespace

import pytest
from atria_spec.payment_sandbox import (
    CHECK_MINUTES_ENV,
    CHECK_ROLE_ENV,
    CHECK_SCHEDULES_ENV,
    PAYMENT_CHECK_PATH,
    PAYMENT_CLOSE_PATH,
    PAYMENTS_PATH,
    WEBHOOK_HEADER,
    WEBHOOK_PATH,
)
from botocore.exceptions import ClientError
from test_appointment_payment import (
    ATTEMPT,
    CLINIC,
    DESK,
    PATIENT,
    PATIENT_CALLER,
    PROMPTED,
    REFERENCE,
    TENANT,
    TRANS_ID,
    appointment,
    paid,
    provider,
    reply,
    world,
)

from atria.data import keys
from atria.http import audit
from atria.services.payment_sandbox import handler, unresolved

__all__ = ["provider", "world"]

ARN = "arn:aws:lambda:us-east-1:1:function:payments"
OTHER = "9d1c0f5e-7b2a-4c3d-8e9f-0a1b2c3d4e5f"
MANAGER = {**DESK, "personId": "p-man", "roles": "CLINIC_MANAGER", "staffId": "s-man-1"}
OTHER_UNIT = {**DESK, "clinicId": "c-elsewhere"}
DOCTOR = {**DESK, "roles": "CLINICIAN", "clinicianProfileId": "cp-1"}


class Schedules:
    def __init__(self) -> None:
        self.made: list[dict] = []
        self.fail: str | None = None

    def create_schedule(self, **kwargs):
        if self.fail:
            raise ClientError({"Error": {"Code": self.fail, "Message": ""}}, "CreateSchedule")
        self.made.append(kwargs)


@pytest.fixture
def clock(monkeypatch):
    """Seconds pass between two looks at Fapshi, which refuses more than a few a minute."""
    at = {"now": time.time()}

    def tick():
        at["now"] += 60
        return at["now"]

    monkeypatch.setattr(handler.time, "time", tick)


@pytest.fixture
def schedules(monkeypatch, world, clock):
    made = Schedules()
    monkeypatch.setattr(unresolved, "_scheduler", made)
    monkeypatch.setenv(CHECK_MINUTES_ENV, "10,60,1440")
    monkeypatch.setenv(CHECK_SCHEDULES_ENV, "payment-checks")
    monkeypatch.setenv(CHECK_ROLE_ENV, "arn:aws:iam::1:role/checks")
    world(
        keys.patient_profile(TENANT, PATIENT),
        {
            "type": "PATIENT_PROFILE",
            "tenantId": TENANT,
            "patientProfileId": PATIENT,
            "personId": "p-patient",
        },
    )
    world(
        keys.person("p-patient"),
        {"type": "PERSON", "personId": "p-patient", "givenName": "Ngo", "familyName": "Biya"},
    )
    return made


def call(method, resource, caller, *, path=None, body=None):
    event = {
        "httpMethod": method,
        "resource": resource,
        "pathParameters": path or {},
        "body": json.dumps(body) if body is not None else None,
        "requestContext": {"authorizer": caller},
    }
    result = handler.handler(event, SimpleNamespace(invoked_function_arn=ARN, aws_request_id="r"))
    return result["statusCode"], json.loads(result["body"])


def pay(provider, attempt=ATTEMPT, trans_id=TRANS_ID):
    reply(provider, {**PROMPTED, "transId": trans_id})
    return call(
        "POST",
        "/appointments/{id}/payment",
        PATIENT_CALLER,
        path={"id": "a-1"},
        body={"attemptId": attempt, "phone": "670000000"},
    )


def standing(caller=PATIENT_CALLER):
    return call("GET", "/appointments/{id}/payment", caller, path={"id": "a-1"})[1]


def fire(schedules, which=-1):
    """What the scheduler does when a check is due."""
    event = json.loads(schedules.made[which]["Target"]["Input"])
    return handler.handler(event, SimpleNamespace(invoked_function_arn=ARN))


def on_the_list(caller=DESK):
    code, body = call("GET", PAYMENTS_PATH, caller)
    assert code == 200
    return body["payments"]


def silent(provider):
    reply(provider, paid(status="PENDING"))


def unanswered(schedules, provider):
    """A payment every check has asked about in vain."""
    assert pay(provider)[0] == 201
    silent(provider)
    for _ in range(3):
        fire(schedules)


class TestTheCheck:
    def test_one_is_arranged_as_the_payment_starts(self, schedules, provider):
        before = dt.datetime.now(dt.UTC)
        pay(provider)
        [check] = schedules.made
        assert check["GroupName"] == "payment-checks"
        assert check["ActionAfterCompletion"] == "DELETE"
        assert len(check["Name"]) <= 64
        assert check["Target"]["Arn"] == ARN
        due = check["ScheduleExpression"].removeprefix("at(").removesuffix(")")
        wait = dt.datetime.fromisoformat(f"{due}+00:00") - before
        assert dt.timedelta(minutes=9) < wait < dt.timedelta(minutes=11)

    def test_a_payment_already_answered_is_not_asked_about_again(self, schedules, provider):
        pay(provider)
        reply(provider, paid())
        assert standing()["paid"] is True
        asked = provider.return_value.request.call_count
        assert fire(schedules) == {"settled": True}
        assert provider.return_value.request.call_count == asked
        assert len(schedules.made) == 1

    def test_it_finds_the_payment_whose_report_never_came(self, schedules, provider):
        pay(provider)
        reply(provider, paid())
        assert fire(schedules) == {"settled": True}
        assert len(schedules.made) == 1
        assert standing()["paid"] is True
        assert on_the_list() == []

    def test_unanswered_it_is_tried_again_later_and_then_listed(self, schedules, provider):
        pay(provider)
        silent(provider)
        assert fire(schedules) == {"settled": False}
        assert fire(schedules) == {"settled": False}
        assert [json.loads(s["Target"]["Input"])["turn"] for s in schedules.made] == [0, 1, 2]
        assert len({s["Name"] for s in schedules.made}) == 3
        assert on_the_list() == []
        fire(schedules)
        assert len(schedules.made) == 3
        [row] = on_the_list()
        assert row["reason"] == "UNANSWERED"

    def test_fapshi_being_down_counts_as_no_answer(self, schedules, provider):
        pay(provider)
        provider.return_value.getresponse.side_effect = TimeoutError
        for _ in range(3):
            fire(schedules)
        assert len(on_the_list()) == 1

    def test_one_fapshi_never_heard_of_is_not_a_persons_to_solve(
        self, schedules, provider, monkeypatch
    ):
        provider.return_value.getresponse.side_effect = TimeoutError
        assert pay(provider)[0] == 502
        provider.return_value.getresponse.side_effect = None
        reply(provider, [])
        monkeypatch.setattr(handler, "UNSENT_AFTER", dt.timedelta(0))
        for _ in range(3):
            result = fire(schedules)
        assert result == {"settled": True}
        assert on_the_list() == []

    def test_a_check_that_cannot_be_arranged_leaves_the_payment_in_sight(self, schedules, provider):
        schedules.fail = "ServiceQuotaExceededException"
        assert pay(provider)[0] == 201
        assert len(on_the_list()) == 1
        reply(provider, paid())
        assert standing()["paid"] is True
        assert on_the_list() == []

    def test_the_same_check_asked_for_twice_is_one(self, schedules, provider):
        schedules.fail = "ConflictException"
        assert pay(provider)[0] == 201
        assert on_the_list() == []

    def test_the_waits_are_the_deployments_own(self, schedules, provider, monkeypatch):
        monkeypatch.setenv(CHECK_MINUTES_ENV, "5")
        pay(provider)
        silent(provider)
        fire(schedules)
        assert len(schedules.made) == 1
        assert len(on_the_list()) == 1


class TestTheList:
    def test_it_says_who_paid_what_and_for_which_visit(self, schedules, provider):
        unanswered(schedules, provider)
        [row] = on_the_list()
        assert row["paymentId"] == REFERENCE
        assert (row["amountMinor"], row["currency"]) == (1500, "XAF")
        assert row["payerPhone"] == "6.. ... 000"
        assert row["patient"] == {"givenName": "Ngo", "familyName": "Biya"}
        assert row["visit"]["appointmentId"] == "a-1"
        assert row["visit"]["startAt"] == "2026-11-20T08:00:00Z"

    def test_each_unit_sees_its_own_and_the_administrator_every_one(self, schedules, provider):
        unanswered(schedules, provider)
        assert len(on_the_list(MANAGER)) == 1
        assert on_the_list(OTHER_UNIT) == []
        admin = {**DESK, "roles": "TENANT_ADMIN", "clinicId": "", "secondFactor": "true"}
        assert len(on_the_list(admin)) == 1
        assert on_the_list({**DESK, "tenantId": "t-other"}) == []

    @pytest.mark.parametrize("caller", [PATIENT_CALLER, DOCTOR])
    def test_patients_and_doctors_have_no_list(self, schedules, provider, caller):
        assert call("GET", PAYMENTS_PATH, caller)[0] == 403

    def test_reading_it_is_on_the_audit_log(self, schedules, provider, audit_log):
        unanswered(schedules, provider)
        on_the_list()
        today = dt.datetime.now(dt.UTC).date()
        entries = audit_log.entries(TENANT, today, today)
        assert [e["action"] for e in entries] == ["payment.list"]

    def test_the_answer_takes_it_off_however_late(self, schedules, provider):
        unanswered(schedules, provider)
        reply(provider, paid())
        event = {
            "httpMethod": "POST",
            "resource": WEBHOOK_PATH,
            "headers": {WEBHOOK_HEADER: "test-hook"},
            "body": json.dumps({"externalId": REFERENCE, "transId": TRANS_ID}),
        }
        assert handler.handler(event, None)["statusCode"] == 200
        assert on_the_list() == []
        assert standing()["paid"] is True


class TestFollowingOneUp:
    def test_asking_again_settles_it(self, schedules, provider):
        unanswered(schedules, provider)
        reply(provider, paid())
        code, view = call("POST", PAYMENT_CHECK_PATH, DESK, path={"id": REFERENCE})
        assert (code, view["paid"], view["listed"]) == (200, True, False)
        assert on_the_list() == []

    def test_asking_again_in_vain_leaves_it_there(self, schedules, provider):
        unanswered(schedules, provider)
        code, view = call("POST", PAYMENT_CHECK_PATH, DESK, path={"id": REFERENCE})
        assert (code, view["paid"], view["listed"]) == (200, False, True)

    def close(self, caller=DESK, note="Not on the Fapshi statement"):
        return call("POST", PAYMENT_CLOSE_PATH, caller, path={"id": REFERENCE}, body={"note": note})

    def test_closing_it_never_marks_it_paid_and_lets_the_patient_pay(self, schedules, provider):
        unanswered(schedules, provider)
        code, view = self.close()
        assert (code, view["paid"], view["listed"]) == (200, False, False)
        assert on_the_list() == []
        assert (standing()["status"], standing()["paid"]) == ("EXPIRED", False)
        silent(provider)

        def answer(method, path, *args, **kwargs):
            reply(
                provider,
                PROMPTED | {"transId": "zz9K2mn5"} if method == "POST" else paid(status="PENDING"),
            )

        provider.return_value.request.side_effect = answer
        code, view = call(
            "POST",
            "/appointments/{id}/payment",
            PATIENT_CALLER,
            path={"id": "a-1"},
            body={"attemptId": OTHER, "phone": "670000000"},
        )
        assert (code, view["status"]) == (201, "PENDING")

    def test_it_needs_a_few_words(self, schedules, provider):
        unanswered(schedules, provider)
        assert self.close(note="  ")[0] == 400
        assert self.close(note="x" * 301)[0] == 400
        assert len(on_the_list()) == 1

    def test_it_is_closed_once(self, schedules, provider):
        unanswered(schedules, provider)
        self.close()
        assert self.close()[0] == 409

    def test_only_by_the_unit_it_was_made_in(self, schedules, provider):
        unanswered(schedules, provider)
        assert self.close(OTHER_UNIT)[0] == 404
        assert self.close(DOCTOR)[0] == 403
        assert call("POST", PAYMENT_CHECK_PATH, DESK, path={"id": "no-such"})[0] == 404

    def test_nobody_settles_their_own(self, schedules, provider, world):
        unanswered(schedules, provider)
        mine = {**DESK, "patientProfileId": PATIENT, "personId": "p-patient"}
        assert on_the_list(mine) == []
        assert self.close(mine)[0] == 404


class TestPaidAfterAnotherWasAsked:
    """The first prompt was let go of, a second was sent, and the first was paid after all."""

    @pytest.fixture
    def asked_twice(self, schedules, provider, monkeypatch):
        provider.return_value.getresponse.side_effect = TimeoutError
        pay(provider)
        provider.return_value.getresponse.side_effect = None
        reply(provider, [])
        monkeypatch.setattr(handler, "UNSENT_AFTER", dt.timedelta(0))
        assert standing()["status"] == "EXPIRED"

        def answer(method, path, *args, **kwargs):
            reply(provider, PROMPTED | {"transId": "zz9K2mn5"} if method == "POST" else [])

        provider.return_value.request.side_effect = answer
        code, _ = call(
            "POST",
            "/appointments/{id}/payment",
            PATIENT_CALLER,
            path={"id": "a-1"},
            body={"attemptId": OTHER, "phone": "670000000"},
        )
        assert code == 201
        provider.return_value.request.side_effect = None

    def test_the_visit_counts_as_paid(self, asked_twice, schedules, provider):
        reply(provider, [paid()])
        fire(schedules, 0)
        assert standing()["paid"] is True
        assert standing()["attemptId"] == ATTEMPT
        assert on_the_list() == []

    def test_both_paid_is_for_a_person_to_give_back(self, asked_twice, schedules, provider):
        reply(provider, [paid()])
        fire(schedules, 0)
        second = json.loads(schedules.made[1]["Target"]["Input"])["paymentCheck"]
        reply(
            provider,
            paid() | {"transId": "zz9K2mn5", "externalId": second, "userId": second},
        )
        fire(schedules, 1)
        [row] = on_the_list()
        assert (row["paymentId"], row["reason"]) == (second, "PAID_AGAIN")
        # Asked about again, it is still owed back until a person says otherwise.
        assert call("POST", PAYMENT_CHECK_PATH, DESK, path={"id": second})[1]["listed"] is True
        code, view = call(
            "POST", PAYMENT_CLOSE_PATH, DESK, path={"id": second}, body={"note": "Given back"}
        )
        assert (code, view["paid"], view["listed"]) == (200, True, False)
        assert standing()["paid"] is True


def test_the_list_holds_only_what_is_unresolved(schedules, provider, world):
    unanswered(schedules, provider)
    appointment(world, appointment_id="a-2")
    assert [row["visit"]["appointmentId"] for row in on_the_list()] == ["a-1"]
    assert on_the_list()[0]["visit"]["clinicId"] == CLINIC
    assert "payments" in audit.LIST_FIELDS
