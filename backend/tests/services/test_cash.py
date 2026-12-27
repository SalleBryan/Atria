"""A fee paid in cash at the front desk, and what was taken in a day (ADR 0036)."""

from __future__ import annotations

import datetime as dt
import json

import pytest
from atria_spec.payment_sandbox import (
    CASH_PATH,
    CASH_UNDO_PATH,
    PAYMENT_CLOSE_PATH,
    TAKEN_PATH,
    WEBHOOK_HEADER,
    WEBHOOK_PATH,
)
from test_appointment_payment import (
    ATTEMPT,
    CLINIC,
    DESK,
    PATIENT_CALLER,
    REFERENCE,
    TENANT,
    TRANS_ID,
    appointment,
    paid,
    provider,
    reply,
    world,
)
from test_payment_checks import (
    DOCTOR,
    MANAGER,
    OTHER,
    OTHER_UNIT,
    call,
    clock,
    on_the_list,
    pay,
    schedules,
    silent,
    standing,
    unanswered,
)

from atria.data import keys
from atria.services.payment_sandbox import cash, handler

__all__ = ["clock", "provider", "schedules", "world"]

ADMIN = {
    "personId": "p-adm",
    "tenantId": TENANT,
    "roles": "TENANT_ADMIN",
    "staffId": "s-adm",
    "secondFactor": "true",
}
THIRD = "5c9e1a7d-3b2f-4e6a-9d8c-7f6e5d4c3b2a"


@pytest.fixture
def desk(world, schedules):
    """The desk has a name, for the lines that say who took the money."""
    world(
        keys.staff_membership(TENANT, "s-rec-1"),
        {
            "type": "STAFF_MEMBERSHIP",
            "staffMembershipId": "s-rec-1",
            "personId": "p-rec",
            "tenantId": TENANT,
            "roles": ["RECEPTIONIST"],
            "status": "ACTIVE",
        },
    )
    world(
        keys.person("p-rec"),
        {"type": "PERSON", "personId": "p-rec", "givenName": "Marie", "familyName": "Eto"},
    )
    return world


def take(caller=DESK, attempt=ATTEMPT, **more):
    return call("POST", CASH_PATH, caller, path={"id": "a-1"}, body={"attemptId": attempt, **more})


def undo(caller=DESK, reason="Wrong patient"):
    return call("POST", CASH_UNDO_PATH, caller, path={"id": "a-1"}, body={"reason": reason})


def taken(caller=DESK, **query):
    event = {
        "httpMethod": "GET",
        "resource": TAKEN_PATH,
        "queryStringParameters": query or None,
        "requestContext": {"authorizer": caller},
    }
    result = handler.handler(event, None)
    return result["statusCode"], json.loads(result["body"])


class TestTakingIt:
    def test_the_visit_is_paid_and_says_who_took_it(self, desk):
        code, body = take()
        assert code == 201
        assert body["paid"]
        assert body["method"] == "CASH"
        assert body["takenBy"] == "Marie Eto"
        assert body["takenAt"]
        assert standing(DESK)["takenBy"] == "Marie Eto"

    def test_the_amount_is_the_price_it_was_booked_at(self, desk):
        priced = standing()["amount"]
        code, body = take(amount=1, amountMinor=1)
        assert (code, body["amount"]) == (201, priced)

    def test_the_patient_sees_it_is_paid_and_not_by_whom(self, desk):
        take()
        seen = standing(PATIENT_CALLER)
        assert seen["paid"]
        assert seen["method"] == "CASH"
        assert "takenBy" not in seen

    def test_the_same_press_sent_twice_is_one_payment(self, desk):
        assert take()[0] == 201
        assert take()[0] == 200
        assert len(taken()[1]["payments"]) == 1

    @pytest.mark.parametrize("caller", [PATIENT_CALLER, MANAGER, DOCTOR, ADMIN, OTHER_UNIT])
    def test_only_the_units_receptionist_takes_it(self, desk, caller):
        assert take(caller)[0] == 403

    def test_nobody_takes_their_own_fee(self, desk):
        assert take({**DESK, "patientProfileId": "pp-1"})[0] == 403

    @pytest.mark.parametrize("state", ["PATIENT_CANCELLED", "DISRUPTED", "NO_SHOW"])
    def test_a_visit_that_is_not_going_ahead_has_nothing_to_pay(self, desk, state):
        appointment(desk, state=state)
        assert take()[0] == 409


class TestNeverTwice:
    def test_cash_is_refused_once_it_was_paid_in_cash(self, desk):
        take()
        code, body = take(attempt=OTHER)
        assert (code, body["detail"]["rule"]) == (409, "ALREADY_PAID")

    def test_cash_is_refused_once_it_was_paid_by_phone(self, desk, provider):
        pay(provider)
        reply(provider, paid())
        assert standing()["paid"]
        assert take(attempt=OTHER)[1]["detail"]["rule"] == "ALREADY_PAID"

    def test_a_prompt_paid_a_moment_ago_is_found_before_cash_is_taken(self, desk, provider):
        pay(provider)
        reply(provider, paid())
        assert take(attempt=OTHER)[1]["detail"]["rule"] == "ALREADY_PAID"

    def test_cash_waits_for_a_prompt_on_the_phone(self, desk, provider):
        pay(provider)
        silent(provider)
        assert take(attempt=OTHER)[1]["detail"]["rule"] == "PROMPT_WAITING"

    def test_a_phone_is_not_asked_once_cash_was_taken(self, desk, provider):
        take()
        code, body = pay(provider, OTHER)
        assert (code, body["detail"]["rule"]) == (409, "ALREADY_PAID")

    def test_a_failed_prompt_leaves_cash_to_pay(self, desk, provider):
        pay(provider)
        reply(provider, paid(status="FAILED"))
        assert take(attempt=OTHER)[0] == 201

    def test_a_late_mobile_payment_is_listed_to_be_given_back(self, desk, schedules, provider):
        late(schedules, provider)
        assert standing()["method"] == "CASH"
        assert [p["reason"] for p in on_the_list()] == ["PAID_AGAIN"]


def close(note):
    """The desk settles a listed mobile payment by hand."""
    path = {"id": REFERENCE}
    assert call("POST", PAYMENT_CLOSE_PATH, DESK, path=path, body={"note": note})[0] == 200


def late(schedules, provider):
    """The desk let a silent prompt go and took cash; then the prompt was paid after all."""
    unanswered(schedules, provider)
    close("nothing on the phone")
    assert take(attempt=OTHER)[0] == 201
    reply(provider, paid())
    handler.handler(
        {
            "httpMethod": "POST",
            "resource": WEBHOOK_PATH,
            "headers": {WEBHOOK_HEADER: "test-hook"},
            "body": json.dumps({"externalId": REFERENCE, "transId": TRANS_ID}),
        },
        None,
    )


class TestTakingItBack:
    def test_the_visit_is_unpaid_again_and_both_are_kept(self, desk):
        take()
        code, body = undo()
        assert (code, body["paid"], body["status"]) == (200, False, "UNDONE")
        (row,) = taken()[1]["payments"]
        assert row["standing"] == "UNDONE"
        assert (row["takenBy"], row["undoneBy"]) == ("Marie Eto", "Marie Eto")
        assert row["undoneReason"] == "Wrong patient"

    def test_it_takes_a_reason(self, desk):
        take()
        assert undo(reason=" ")[0] == 400
        assert standing()["paid"]

    def test_it_can_be_paid_again_either_way(self, desk, provider):
        take()
        undo()
        assert take(attempt=OTHER)[0] == 201
        undo()
        assert pay(provider, THIRD)[0] == 201

    def test_only_on_the_day_it_was_taken(self, desk, monkeypatch):
        take()
        tomorrow = dt.datetime.now(dt.UTC) + dt.timedelta(days=1)
        monkeypatch.setattr(cash, "now", lambda: tomorrow)
        assert undo()[1]["detail"]["rule"] == "UNDO_SAME_DAY"

    def test_a_mobile_payment_is_never_undone(self, desk, provider):
        pay(provider)
        reply(provider, paid())
        standing()
        assert undo()[1]["detail"]["rule"] == "NOTHING_TO_UNDO"

    @pytest.mark.parametrize("caller", [PATIENT_CALLER, MANAGER, ADMIN, OTHER_UNIT])
    def test_only_whoever_may_record_it(self, desk, caller):
        take()
        assert undo(caller)[0] == 403

    def test_the_mobile_payment_that_came_second_then_pays_the_visit(
        self, desk, schedules, provider
    ):
        late(schedules, provider)
        code, body = undo()
        assert (code, body["paid"]) == (200, True)
        assert "method" not in body
        assert standing()["paid"]
        assert on_the_list() == []


class TestWhatWasTaken:
    def test_cash_and_mobile_money_are_apart_in_the_totals(self, desk, provider):
        amount = take(attempt=OTHER)[1]["amount"]
        undo()
        pay(provider)
        reply(provider, paid())
        standing()
        body = taken()[1]
        assert {p["method"]: p["standing"] for p in body["payments"]} == {
            "CASH": "UNDONE",
            "MOBILE_MONEY": "TAKEN",
        }
        assert body["totals"] == [
            {"method": "MOBILE_MONEY", "currency": "XAF", "count": 1, "amountMinor": amount}
        ]

    def test_money_given_back_is_not_counted(self, desk, schedules, provider):
        late(schedules, provider)
        both = taken()[1]
        assert sorted(s["method"] for s in both["totals"]) == ["CASH", "MOBILE_MONEY"]
        close("given back in cash")
        after = taken()[1]
        assert [s["method"] for s in after["totals"]] == ["CASH"]
        assert {p["standing"] for p in after["payments"]} == {"TAKEN", "GIVEN_BACK"}

    def test_a_unit_reads_its_own_and_the_hospital_all(self, desk):
        take()
        assert len(taken(MANAGER)[1]["payments"]) == 1
        assert taken(OTHER_UNIT)[1]["payments"] == []
        assert len(taken(ADMIN)[1]["payments"]) == 1
        assert taken(ADMIN, clinic="c-elsewhere")[1]["payments"] == []
        assert taken(MANAGER, clinic="c-elsewhere")[0] == 403
        assert taken(DOCTOR)[0] == 403
        assert taken(PATIENT_CALLER)[0] == 403

    def test_another_day_is_another_list(self, desk):
        take()
        assert taken(**{"from": "2026-01-01"})[1]["payments"] == []

    @pytest.mark.parametrize(
        "query",
        [
            {"from": "yesterday"},
            {"from": "2026-12-02", "to": "2026-12-01"},
            {"from": "2026-01-01", "to": "2026-03-01"},
        ],
    )
    def test_days_that_make_no_sense_are_refused(self, desk, query):
        assert taken(**query)[0] == 400


class TestTheAuditLog:
    def test_both_the_payment_and_the_undoing_are_written(self, desk, audit_log):
        amount = take()[1]["amount"]
        undo()
        today = dt.datetime.now(dt.UTC).date()
        entries = audit_log.entries(TENANT, today, today)
        first = next(e for e in entries if e["action"] == "payment.cash")
        second = next(e for e in entries if e["action"] == "payment.cash_undo")
        assert first["changes"] == [{"field": "cash", "before": None, "after": f"{amount} XAF"}]
        assert second["changes"] == [{"field": "cash", "before": f"{amount} XAF", "after": None}]
        assert second["reason"] == "Wrong patient"
        assert {first["clinicId"], second["clinicId"]} == {CLINIC}
        assert first["patientProfileIds"] == ["pp-1"]
