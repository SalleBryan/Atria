# ruff: noqa: F401, F811  the world fixture is imported, and pytest passes it by name
"""A mobile number confirmed by a code sent to it (FR-ACC-15, ADR 0043)."""

from __future__ import annotations

import datetime as dt
import re

import pytest
from test_appointment_cancel import NOW, TENANT, wired
from test_guardians import account, call, rule, world

from atria.core import phone_codes as rules
from atria.core import settings, sms
from atria.core.errors import Invalid
from atria.data import keys
from atria.data import phone_codes as store_module
from atria.data.people import People
from atria.data.register import Register
from atria.services.identity import handler as identity
from atria.services.identity import phone as service
from atria.services.notify import sender

pytestmark = pytest.mark.usefixtures("table")

NUMBER, OTHER = "+237600000001", "+237677000002"


@pytest.fixture
def desk(world, monkeypatch):
    """Codes switched on, with every text caught here."""
    repository, _clinician, mother, clock, _pool = world
    texts: list[tuple[str, str]] = []
    monkeypatch.setattr(service, "ON", True)
    monkeypatch.setattr(store_module, "right_now", lambda: clock["now"])
    monkeypatch.setattr(sender, "send_sms", lambda text, to, **_k: texts.append((to, text)) or "m")
    return repository, mother, clock, texts


def ask(who, **body):
    return call(identity.handler, "POST", "/me/phone/code", who, body=body)


def give(who, code):
    return call(identity.handler, "POST", "/me/phone/verify", who, body={"code": code})


def me(who):
    return call(identity.handler, "GET", "/me", who)[1]


def code_in(text: str) -> str:
    return re.search(r"\b\d{6}\b", text).group()


def wrong(code: str) -> str:
    return f"{(int(code) + 1) % 1_000_000:06d}"


def set_tenant(repository, **changes) -> None:
    repository.update_existing(keys.tenant(TENANT), set_values=changes, what="tenant")


class TestTheCode:
    def test_fr_acc_15_only_the_code_confirms_the_number(self, desk):
        repository, mother, _clock, texts = desk
        before = me(mother)
        assert (before["phoneVerified"], before["phoneCodes"]) == (False, True)
        status, answer = ask(mother)
        assert status == 201
        assert (answer["sentTo"], answer["digits"]) == ("+237 ... 00 01", 6)
        ((to, text),) = texts
        assert to == NUMBER
        code = code_in(text)
        assert code not in str(answer)
        status, after = give(mother, f"{code[:3]} {code[3:]}")
        assert (status, after["phoneVerified"]) == (200, True)
        held = repository.get(keys.person(mother["personId"]))
        assert held["phoneVerifiedAt"] == NOW.strftime("%Y-%m-%dT%H:%M:%SZ")

    def test_a_code_works_once(self, desk):
        _repository, mother, _clock, texts = desk
        ask(mother)
        code = code_in(texts[0][1])
        assert give(mother, code)[0] == 200
        assert give(mother, code)[0] == 409

    def test_nothing_that_is_kept_shows_the_code(self, desk):
        repository, mother, _clock, texts = desk
        ask(mother)
        assert code_in(texts[0][1]) not in str(repository.get(keys.phone_code(mother["personId"])))

    def test_five_wrong_codes_and_it_is_over_even_for_the_right_one(self, desk):
        _repository, mother, _clock, texts = desk
        ask(mother)
        code = code_in(texts[0][1])
        for left in (4, 3, 2, 1):
            status, answer = give(mother, wrong(code))
            assert (status, answer.get("error", answer)["detail"]["left"]) == (400, left)
        assert rule(give(mother, wrong(code))[1]) == "CODE_OVER"
        assert rule(give(mother, code)[1]) == "CODE_OVER"

    def test_letters_are_not_a_try(self, desk):
        _repository, mother, _clock, texts = desk
        ask(mother)
        for _ in range(8):
            assert rule(give(mother, "12x")[1]) == "CODE_WRONG"
        assert give(mother, code_in(texts[0][1]))[0] == 200

    def test_a_code_is_over_after_its_minutes(self, desk):
        _repository, mother, clock, texts = desk
        ask(mother)
        clock["now"] = NOW + dt.timedelta(minutes=10)
        assert rule(give(mother, code_in(texts[0][1]))[1]) == "CODE_OVER"

    def test_somebody_elses_code_confirms_nothing(self, desk):
        repository, mother, _clock, texts = desk
        ask(mother)
        other = account(People(repository), "Paul", "1980-01-01", OTHER, "paul@example.com")
        ask(other)
        mine, theirs = (code_in(t[1]) for t in texts)
        if mine != theirs:
            assert rule(give(other, mine)[1]) == "CODE_WRONG"

    @pytest.mark.parametrize("language", ["en", "fr", "pcm"])
    def test_it_is_one_text_and_never_two(self, language):
        assert sms.segments(rules.text("012345", minutes=30, language=language)) == 1


class TestWhatAStrangerCanSpend:
    def test_one_request_is_one_text_and_the_next_waits(self, desk):
        _repository, mother, clock, texts = desk
        assert ask(mother)[0] == 201
        status, answer = ask(mother)
        assert (status, rule(answer)) == (429, "CODE_JUST_SENT")
        clock["now"] = NOW + dt.timedelta(seconds=60)
        assert ask(mother)[0] == 201
        assert len(texts) == 2

    def later(self, clock) -> None:
        clock["now"] += dt.timedelta(minutes=2)

    def test_a_number_gets_three_in_a_day_whoever_asks(self, desk):
        repository, mother, clock, texts = desk
        other = account(People(repository), "Paul", "1980-01-01", NUMBER, "paul@example.com")
        for who in (mother, other, mother):
            assert ask(who)[0] == 201
            self.later(clock)
        assert rule(ask(other)[1]) == "TOO_MANY_FOR_NUMBER"
        assert len(texts) == 3
        clock["now"] += dt.timedelta(days=1)
        assert ask(other)[0] == 201

    def test_an_account_gets_three_in_a_day_whatever_the_number(self, desk):
        _repository, mother, clock, texts = desk
        for n in range(3):
            assert ask(mother, phoneE164=f"+23767700001{n}")[0] == 201
            self.later(clock)
        assert rule(ask(mother, phoneE164="+237677000019")[1]) == "TOO_MANY_FOR_NUMBER"
        assert len(texts) == 3

    def test_the_hospital_sends_so_many_in_a_day_and_reminders_keep_their_money(self, desk):
        repository, mother, _clock, texts = desk
        set_tenant(repository, phoneCodesPerDay=1)
        other = account(People(repository), "Paul", "1980-01-01", OTHER, "paul@example.com")
        assert ask(mother)[0] == 201
        assert rule(ask(other)[1]) == "TOO_MANY_TODAY"
        assert len(texts) == 1
        assert repository.get(keys.sms_spend(TENANT, "2026-03-01")) is None
        # What was refused was not counted against the number either.
        set_tenant(repository, phoneCodesPerDay=9)
        for _ in range(3):
            assert ask(other)[0] == 201
            self.later(_clock)

    def test_a_number_abroad_is_never_texted(self, desk):
        _repository, mother, _clock, texts = desk
        for number in ("+33612345678", "+237222222222", "+2376770000021"):
            assert rule(ask(mother, phoneE164=number)[1]) == "NOT_REACHABLE"
        assert texts == []

    def test_a_text_that_did_not_go_costs_nothing_and_says_nothing(self, desk, monkeypatch, capfd):
        _repository, mother, _clock, _texts = desk
        said: list[str] = []

        def refuse(text, _to, **_k):
            said.append(text)
            raise RuntimeError(f"refused: {text}")

        with monkeypatch.context() as broken:
            broken.setattr(sender, "send_sms", refuse)
            for _ in range(4):
                assert ask(mother)[0] == 500
        assert ask(mother)[0] == 201
        out = "".join(capfd.readouterr())
        assert not any(code_in(text) in out for text in said)

    def test_switched_off_nothing_is_sent_and_nothing_is_offered(self, desk, monkeypatch):
        repository, mother, _clock, texts = desk
        set_tenant(repository, phoneCodesPerDay=0)
        assert me(mother)["phoneCodes"] is False
        assert rule(ask(mother)[1]) == "CODES_OFF"
        set_tenant(repository, phoneCodesPerDay=20)
        monkeypatch.setattr(service, "ON", False)
        assert me(mother)["phoneCodes"] is False
        assert rule(ask(mother)[1]) == "CODES_OFF"
        assert texts == []


class TestAnotherNumber:
    def test_a_confirmed_number_changes_only_once_the_new_one_answers(self, desk):
        repository, mother, clock, texts = desk
        ask(mother)
        give(mother, code_in(texts[0][1]))
        assert rule(ask(mother)[1]) == "CONFIRMED"
        clock["now"] += dt.timedelta(minutes=2)
        assert ask(mother, phoneE164=OTHER)[0] == 201
        assert me(mother)["phoneE164"] == NUMBER
        answer = give(mother, code_in(texts[1][1]))[1]
        assert (answer["phoneE164"], answer["phoneVerified"]) == (OTHER, True)
        # The desk finds them by the new number, and no longer by the old one.
        register = Register(repository)
        found = lambda q: [r["patientProfileId"] for r in register.search(TENANT, q)]  # noqa: E731
        assert found(OTHER) == [mother["patientProfileId"]]
        assert found(NUMBER) == []

    def test_an_older_code_does_not_undo_a_correction(self, desk):
        _repository, mother, _clock, texts = desk
        ask(mother)
        call(identity.handler, "PATCH", "/me", mother, body={"phoneE164": OTHER})
        assert rule(give(mother, code_in(texts[0][1]))[1]) == "CODE_OVER"
        assert me(mother)["phoneE164"] == OTHER


@pytest.mark.parametrize(
    ("field", "good", "bad"),
    [
        ("phoneCodeMinutes", 5, 2),
        ("phoneCodeWaitSeconds", 120, 5),
        ("phoneCodesPerNumber", 1, 0),
        ("phoneCodesPerDay", 0, 1001),
    ],
)
def test_each_limit_is_a_setting_with_its_bounds(field, good, bad):
    changes = lambda v: settings.tenant_changes({field: v}, tenant={}, pack={}, packs={})  # noqa: E731
    assert changes(good) == {field: good}
    with pytest.raises(Invalid):
        changes(bad)
