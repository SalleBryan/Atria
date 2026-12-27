# ruff: noqa: F401, F811  the wired fixture is imported, and pytest passes it by name
"""A doctor hears of what others change in their hours and time off (ADR 0040).

From the manager's save to one email: the change is kept, the stream puts a job
on the outbox, the sender waits in case more is coming, and only the last
change sends. The doctor also reads it in Atria until they say they have.
Never an SMS.
"""

from __future__ import annotations

import datetime as dt
import json

import pytest
from botocore.exceptions import ClientError
from test_appointment_cancel import DOUALA, TENANT, body_of, staff_context, wired
from test_availability import call, clinician_context, manager_context, shared_booking
from test_reminder_jobs import FakeScheduler

from atria.core import schedule_notice as rules
from atria.data import keys
from atria.data.booking import Booking
from atria.data.messages import FAILED, SENT, Messages
from atria.data.people import People
from atria.services.directory import messages as console
from atria.services.notify import outbox, sender

pytestmark = pytest.mark.usefixtures("table")

HOURS = "/clinicians/{id}/hours"
TIME_OFF = "/clinicians/{id}/time-off"
GROUP = "/clinicians/{id}/time-off/{groupId}"
CHANGES = "/clinicians/{id}/changes"
SEEN = "/clinicians/{id}/changes/seen"
WEEK = {str(day): {"start": "08:00", "end": "17:00"} for day in range(7)}
SHORT = {**WEEK, "2": {"start": "08:00", "end": "12:00"}}


class Ses:
    def __init__(self) -> None:
        self.sent: list[dict] = []
        self.fail: Exception | None = None

    def send_email(self, **kwargs):
        if self.fail:
            raise self.fail
        self.sent.append(kwargs)
        return {"MessageId": f"ses-{len(self.sent)}"}

    @property
    def text(self) -> str:
        return self.sent[-1]["Content"]["Simple"]["Body"]["Text"]["Data"]


class Unit:
    """The unit, and a clock that moves between one save and the next."""

    def __init__(self, repo, clinician, monkeypatch) -> None:
        from atria.services.directory import availability as service

        self.repo, self.clinician = repo, clinician
        self.now = dt.datetime(2026, 3, 1, 9, 0, tzinfo=dt.UTC)
        self.ses, self.scheduler = Ses(), FakeScheduler()
        data = Booking(repo, clock=lambda: self.now)
        monkeypatch.setattr(service, "_booking", data)
        monkeypatch.setattr(sender, "_booking", data)
        monkeypatch.setattr(sender, "_people", People(repo))
        monkeypatch.setattr(sender, "_messages", Messages(repo, clock=lambda: self.now))
        monkeypatch.setattr(sender, "_ses", self.ses)
        monkeypatch.setattr(sender, "_scheduler", self.scheduler)
        monkeypatch.setattr(sender, "_sns", None)
        monkeypatch.setattr(sender, "SENDER", "atria@atria.invalid")
        monkeypatch.setattr(sender, "APP_URL", "https://atria.invalid")
        self.person_id = repo.get(keys.staff_membership(TENANT, clinician))["personId"]
        self.person(self.person_id, email="doctor@atria.invalid", preferredLanguage="en")
        repo.put(
            keys.person("p-man"),
            {"type": "PERSON", "personId": "p-man", "givenName": "Rose", "familyName": "Obi"},
        )

    def person(self, person_id, **values):
        self.repo.update_existing(keys.person(person_id), set_values=values, what="person")

    def save(self, method, resource, body=None, *, context=None, extra=None, after=1):
        self.now += dt.timedelta(minutes=after)
        result = call(
            method,
            resource,
            self.clinician,
            context=context or manager_context(),
            body=body,
            extra=extra,
        )
        assert result["statusCode"] in (200, 201), result["body"]
        return body_of(result)

    def hours(self, week, **kwargs):
        return self.save("PUT", HOURS, {"days": week}, **kwargs)

    def off(self, **kwargs):
        body = {"kind": "LEAVE", "from": "2026-03-10", "to": "2026-03-12", "reason": "rest"}
        return self.save("POST", TIME_OFF, {**body, **kwargs})

    def kept(self):
        return self.repo.query_partition(
            keys.availability_template(TENANT, self.clinician, 0).pk, sk_prefix="CHANGE#"
        )

    def run(self):
        """Every change through the outbox, then every wait as it ends."""
        for change in self.kept():
            image = {k: {"S": str(v)} for k, v in change.items()}
            for job in outbox.jobs_due({"dynamodb": {"NewImage": image}}):
                sender.deliver(job)
        fired = [json.loads(s["Target"]["Input"]) for s in self.scheduler.schedules.values()]
        self.scheduler.schedules.clear()
        self.now += dt.timedelta(minutes=rules.DEFAULT_WAIT_MINUTES)
        return [sender.deliver(job) for job in fired]

    def unread(self, resource=CHANGES, body=None, context=None):
        return call(
            "POST" if body else "GET",
            resource,
            self.clinician,
            context=context or clinician_context(self.clinician),
            body=body,
        )


@pytest.fixture
def unit(monkeypatch, wired, shared_booking):
    return Unit(*wired, monkeypatch)


class TestTheEmail:
    def test_new_hours_say_who_what_and_from_when(self, unit):
        unit.hours(SHORT)
        assert unit.run() == ["sent"]
        text = unit.ses.text
        assert "Wednesday: 08:00 to 12:00 (was 08:00 to 17:00)" in text
        assert "Thursday" not in text
        assert "Changed by: Rose Obi" in text
        assert "from 01 March 2026" in text
        assert unit.ses.sent[0]["Destination"] == {"ToAddresses": ["doctor@atria.invalid"]}
        html = unit.ses.sent[0]["Content"]["Simple"]["Body"]["Html"]["Data"]
        assert "https://atria.invalid/console/availability" in html

    def test_several_edits_make_one_email(self, unit):
        unit.hours(SHORT)
        unit.hours({**SHORT, "4": None})
        unit.off()
        assert unit.run() == ["later", "later", "sent"]
        assert len(unit.ses.sent) == 1
        text = unit.ses.text
        assert "Wednesday: 08:00 to 12:00" in text
        assert "Friday: Day off (was 08:00 to 17:00)" in text
        assert "Leave added: 10 March 2026 to 12 March 2026" in text

    def test_the_wait_is_the_tenants(self, unit):
        unit.repo.update_existing(
            keys.tenant(TENANT), set_values={"scheduleNoticeWaitMinutes": 3}, what="tenant"
        )
        unit.hours(SHORT)
        change = unit.kept()[0]
        sender.deliver(outbox.doctor_job(change))
        (schedule,) = unit.scheduler.schedules.values()
        assert schedule["ScheduleExpression"] == "at(2026-03-01T09:04:00)"
        assert schedule["Target"]["SqsParameters"] == {"MessageGroupId": unit.clinician}

    def test_a_change_undone_in_time_is_no_news(self, unit):
        group = unit.off()["groupId"]
        unit.save("DELETE", GROUP, extra={"groupId": group})
        unit.hours(SHORT)
        unit.hours(WEEK)
        assert unit.run()[-1] == "nothing-left"
        assert unit.ses.sent == []
        assert body_of(unit.unread())["changes"] == []

    def test_time_given_back_later_is_told(self, unit):
        group = unit.off()["groupId"]
        assert unit.run() == ["sent"]
        unit.save("DELETE", GROUP, extra={"groupId": group})
        assert unit.run()[-1] == "sent"
        assert "Leave removed: 10 March 2026 to 12 March 2026" in unit.ses.text

    def test_a_second_delivery_sends_nothing_more(self, unit):
        unit.hours(SHORT)
        unit.run()
        unit.run()
        assert len(unit.ses.sent) == 1

    def test_the_reason_stays_out_of_the_email(self, unit):
        unit.off(reason="an operation")
        unit.run()
        assert "operation" not in json.dumps(unit.ses.sent)

    @pytest.mark.parametrize(
        ("language", "words"),
        [("fr", "Congé ajouté : 10/03/2026 au 12/03/2026"), ("pcm", "Leave don add")],
    )
    def test_it_is_in_the_doctors_language(self, unit, language, words):
        unit.person(unit.person_id, preferredLanguage=language)
        unit.off()
        unit.run()
        assert words in unit.ses.text

    def test_every_language_says_every_thing(self):
        assert {frozenset(words) for words in rules.TEXT.values()} == {frozenset(rules.TEXT["en"])}

    def test_nobody_is_texted_without_an_email_address(self, unit):
        unit.person(unit.person_id, email="")
        unit.hours(SHORT)
        assert unit.run() == ["no-address"]
        assert unit.ses.sent == []
        assert len(body_of(unit.unread())["changes"]) == 1

    def test_somebody_who_has_left_is_not_written_to(self, unit):
        unit.hours(SHORT)
        unit.repo.update_existing(
            keys.staff_membership(TENANT, unit.clinician),
            set_values={"status": "SUSPENDED"},
            what="membership",
        )
        assert unit.run() == ["no-address"]

    def test_it_is_logged_and_no_patients_list_shows_it(self, unit):
        unit.hours(SHORT)
        unit.run()
        (row,) = Messages(unit.repo).for_day(TENANT, "2026-03-01")
        assert (row["kind"], row["deliveryState"], row["appointmentId"]) == (
            "SCHEDULE_CHANGED",
            SENT,
            None,
        )
        assert console._listed(Booking(unit.repo), TENANT, [row])["messages"] == []

    def test_a_failure_is_logged_and_tried_again_on_the_same_row(self, unit):
        unit.hours(SHORT)
        sender.deliver(outbox.doctor_job(unit.kept()[0]))
        job = json.loads(next(iter(unit.scheduler.schedules.values()))["Target"]["Input"])
        unit.ses.fail = ClientError({"Error": {"Code": "Throttling", "Message": "x"}}, "SendEmail")
        with pytest.raises(ClientError):
            sender.deliver(job)
        assert Messages(unit.repo).for_day(TENANT, "2026-03-01")[0]["deliveryState"] == FAILED
        unit.ses.fail = None
        assert sender.deliver(job) == "sent"
        (row,) = Messages(unit.repo).for_day(TENANT, "2026-03-01")
        assert row["deliveryState"] == SENT

    def test_a_refused_address_is_not_tried_again(self, unit):
        unit.hours(SHORT)
        unit.ses.fail = ClientError(
            {"Error": {"Code": "MessageRejected", "Message": "x"}}, "SendEmail"
        )
        assert unit.run() == ["refused"]


class TestWhatIsKept:
    def test_the_same_hours_again_are_no_change(self, unit):
        unit.hours(WEEK)
        assert unit.kept() == []

    def test_what_a_doctor_reports_themselves_is_no_news_to_them(self, unit):
        unit.save(
            "POST",
            TIME_OFF,
            {"kind": "UNAVAILABLE", "date": "2026-03-01", "reason": "ill"},
            context=clinician_context(unit.clinician),
        )
        assert unit.kept() == []

    def test_a_refused_block_is_not_told(self, unit, monkeypatch):
        from atria.services.directory import availability as service

        monkeypatch.setattr(service, "_inside", lambda *_a: [{"reference": "APT-1"}])
        result = call(
            "POST",
            TIME_OFF,
            unit.clinician,
            context=manager_context(),
            body={"kind": "BLOCK", "date": "2026-03-10", "reason": "meeting"},
        )
        assert result["statusCode"] == 409
        assert unit.kept() == []

    def test_a_notice_that_cannot_be_kept_does_not_undo_the_save(self, unit, monkeypatch):
        from atria.data.availability import Availability

        def broken(*_args, **_kwargs):
            raise RuntimeError("no table")

        monkeypatch.setattr(Availability, "record_change", broken)
        assert unit.hours(SHORT)["hours"]["2"] == {"start": "08:00", "end": "12:00"}

    def test_marking_a_change_is_not_a_new_one(self):
        image = {"type": {"S": "SCHEDULE_CHANGE"}, "clinicianProfileId": {"S": "s-1"}}
        assert outbox.jobs_due({"dynamodb": {"NewImage": image, "OldImage": image}}) == []

    def test_the_outbox_keeps_one_doctors_changes_in_order(self):
        assert outbox.group_of({"clinicianProfileId": "s-1"}) == "s-1"
        assert outbox.group_of({"appointmentId": "a-1"}) == "a-1"


class TestReadingItInAtria:
    def test_the_doctor_sees_it_until_they_say_they_have(self, unit):
        unit.hours(SHORT)
        unit.off()
        found = body_of(unit.unread())
        hours, leave = found["changes"]
        assert hours["by"] == "Rose Obi"
        assert hours["days"] == [
            {
                "weekday": 2,
                "before": {"start": "08:00", "end": "17:00"},
                "after": {"start": "08:00", "end": "12:00"},
            }
        ]
        assert (leave["kind"], leave["from"], leave["to"]) == ("LEAVE", "2026-03-10", "2026-03-12")
        assert "reason" not in leave
        left = body_of(unit.unread(SEEN, {"upTo": found["upTo"]}))
        assert left == {"changes": [], "upTo": None}

    def test_a_change_made_meanwhile_stays(self, unit):
        unit.hours(SHORT)
        upto = body_of(unit.unread())["upTo"]
        unit.off()
        left = body_of(unit.unread(SEEN, {"upTo": upto}))
        assert [c["what"] for c in left["changes"]] == ["TIME_OFF"]

    def test_leave_that_came_to_nothing_does_not_come_back(self, unit):
        group = unit.off()["groupId"]
        unit.hours(SHORT)
        unit.save("DELETE", GROUP, extra={"groupId": group})
        found = body_of(unit.unread())
        assert [c["what"] for c in found["changes"]] == ["HOURS"]
        left = body_of(unit.unread(SEEN, {"upTo": found["upTo"]}))
        assert left["changes"] == []

    def test_time_off_that_is_over_is_dropped(self, unit):
        unit.off()
        unit.now = dt.datetime(2026, 3, 20, 9, 0, tzinfo=dt.UTC)
        assert body_of(unit.unread())["changes"] == []

    def test_it_is_nobody_elses_to_read(self, unit):
        for context in (manager_context(), clinician_context("s-other")):
            assert unit.unread(context=context)["statusCode"] == 403
            assert unit.unread(SEEN, {"upTo": "2026-03-01T09:00:00Z"}, context)["statusCode"] == 403

    def test_up_to_when_must_be_a_time(self, unit):
        assert unit.unread(SEEN, {"upTo": "now"})["statusCode"] == 400
