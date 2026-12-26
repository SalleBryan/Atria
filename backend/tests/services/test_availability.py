# ruff: noqa: F401, F811  the wired fixture is imported, and pytest passes it by name
"""A clinician's hours and time off.

Verifies FR-DIR-03 (working hours per weekday, on the grid, which the free
search then uses), FR-DIR-04 (a block cannot cover a booking), FR-DIR-05 and
FR-STF-10 (leave and marking a clinician unavailable disrupt the visits
inside, and a disrupted visit given a new time is booked again), and who may
do each.

The wiring, the clinician and the booking helper are the cancellation tests'.
The clinic opens 08:00 to 17:00 every day; 2026-03-04 is a Wednesday (weekday
2), and START is 09:00 in Douala.
"""

from __future__ import annotations

import datetime as dt
import json

import pytest
from test_appointment_cancel import (
    CLOCK,
    DOUALA,
    START,
    TENANT,
    TYPE_ID,
    body_of,
    book,
    cancel,
    patient_context,
    staff_context,
    wired,
)

from atria.data import keys
from atria.data.people import staff_list_key
from atria.services.booking import appointments as booking_service
from atria.services.directory import availability as availability_service
from atria.services.directory import clinicians as directory

pytestmark = pytest.mark.usefixtures("table")


def clinician_context(clinician_id: str):
    return {
        "personId": "p-clin",
        "tenantId": TENANT,
        "roles": "CLINICIAN",
        "staffId": clinician_id,
        "clinicId": DOUALA,
    }


def manager_context(**extra):
    return staff_context(personId="p-man", roles="CLINIC_MANAGER", staffId="s-man", **extra)


@pytest.fixture(autouse=True)
def shared_booking(monkeypatch, wired):
    """The availability function reads the same booking data the fixture wired."""
    monkeypatch.setattr(availability_service, "_booking", directory._booking)


def call(method: str, resource: str, clinician_id: str, *, context, body=None, extra=None):
    return availability_service.handler(
        {
            "httpMethod": method,
            "resource": resource,
            "pathParameters": {"id": clinician_id, **(extra or {})},
            "queryStringParameters": None,
            "body": json.dumps(body) if body is not None else None,
            "requestContext": {"authorizer": context},
        },
        None,
    )


def slots(clinician_id: str, date: str) -> list[str]:
    result = directory.handler(
        {
            "httpMethod": "GET",
            "resource": "/clinicians/{id}/slots",
            "pathParameters": {"id": clinician_id},
            "queryStringParameters": {"date": date, "typeId": TYPE_ID},
            "requestContext": {"authorizer": patient_context()},
        },
        None,
    )
    assert result["statusCode"] == 200, result["body"]
    return [s["startAt"] for s in body_of(result)["slots"]]


def appointment(appointment_id: str) -> dict:
    return body_of(
        booking_service.handler(
            {
                "httpMethod": "GET",
                "resource": "/appointments/{id}",
                "pathParameters": {"id": appointment_id},
                "requestContext": {"authorizer": patient_context()},
            },
            None,
        )
    )


class TestHours:
    def test_the_unit_manager_sets_a_clinicians_week(self, wired):
        _repo, clinician = wired
        result = call(
            "PUT",
            "/clinicians/{id}/hours",
            clinician,
            context=manager_context(),
            body={"days": {"2": {"start": "10:00", "end": "12:00"}}},
        )
        assert result["statusCode"] == 200, result["body"]
        read = body_of(
            call("GET", "/clinicians/{id}/availability", clinician, context=staff_context())
        )
        assert read["usesUnitHours"] is False
        assert read["hours"] == {"2": {"start": "10:00", "end": "12:00"}}

    def test_the_free_search_follows_them(self, wired):
        _repo, clinician = wired
        before = slots(clinician, "2026-03-04")
        call(
            "PUT",
            "/clinicians/{id}/hours",
            clinician,
            context=manager_context(),
            body={"days": {"2": {"start": "10:00", "end": "12:00"}}},
        )
        after = slots(clinician, "2026-03-04")
        assert len(after) < len(before)
        # 10:00 in Douala is 09:00 UTC; the last 40-minute hold must end by 12:00.
        assert after[0] == "2026-03-04T09:00:00Z"
        assert after[-1] == "2026-03-04T10:20:00Z"
        # Thursday was not given, so it is a day off.
        assert slots(clinician, "2026-03-05") == []

    def test_without_hours_of_their_own_the_units_apply(self, wired):
        _repo, clinician = wired
        read = body_of(
            call("GET", "/clinicians/{id}/availability", clinician, context=staff_context())
        )
        assert read["usesUnitHours"] is True
        assert slots(clinician, "2026-03-05")

    def test_hours_sit_on_the_grid(self, wired):
        _repo, clinician = wired
        result = call(
            "PUT",
            "/clinicians/{id}/hours",
            clinician,
            context=manager_context(),
            body={"days": {"2": {"start": "10:05", "end": "12:00"}}},
        )
        assert result["statusCode"] == 400

    def test_the_front_desk_cannot_change_them(self, wired):
        _repo, clinician = wired
        result = call(
            "PUT",
            "/clinicians/{id}/hours",
            clinician,
            context=staff_context(),
            body={"days": {"2": {"start": "10:00", "end": "12:00"}}},
        )
        assert result["statusCode"] == 403


class TestTimeOff:
    def take(self, clinician, body, *, context=None):
        return call(
            "POST",
            "/clinicians/{id}/time-off",
            clinician,
            context=context or manager_context(),
            body=body,
        )

    def test_a_block_takes_free_time_out_of_the_search(self, wired):
        _repo, clinician = wired
        result = self.take(
            clinician,
            {
                "kind": "BLOCK",
                "date": "2026-03-04",
                "startTime": "09:00",
                "endTime": "11:00",
                "reason": "Ward round",
            },
        )
        assert result["statusCode"] == 201, result["body"]
        assert not [s for s in slots(clinician, "2026-03-04") if "T08:" in s or "T09:" in s]

    def test_fr_dir_04_a_block_cannot_cover_a_booking(self, wired):
        _repo, clinician = wired
        booked = book(clinician)
        result = self.take(
            clinician,
            {
                "kind": "BLOCK",
                "date": "2026-03-04",
                "startTime": "09:00",
                "endTime": "11:00",
                "reason": "Ward round",
            },
        )
        assert result["statusCode"] == 409
        assert booked["reference"] in body_of(result)["detail"]["references"]
        # Nothing was left behind: the rest of the morning is still offered.
        assert "2026-03-04T09:00:00Z" in slots(clinician, "2026-03-04")

    def test_fr_dir_05_leave_disrupts_the_visits_inside(self, wired):
        _repo, clinician = wired
        booked = book(clinician)
        result = self.take(
            clinician,
            {"kind": "LEAVE", "from": "2026-03-03", "to": "2026-03-05", "reason": "Annual leave"},
        )
        assert result["statusCode"] == 201, result["body"]
        assert [a["appointmentId"] for a in body_of(result)["disrupted"]] == [
            booked["appointmentId"]
        ]
        assert appointment(booked["appointmentId"])["state"] == "DISRUPTED"
        assert slots(clinician, "2026-03-05") == []

    def test_leave_is_whole_days(self, wired):
        _repo, clinician = wired
        result = self.take(
            clinician,
            {
                "kind": "LEAVE",
                "date": "2026-03-04",
                "startTime": "09:00",
                "endTime": "11:00",
                "reason": "x",
            },
        )
        assert result["statusCode"] == 400

    def test_fr_stf_10_the_desk_marks_a_clinician_unavailable(self, wired):
        _repo, clinician = wired
        booked = book(clinician)
        # That morning: the desk may only record today's absence.
        CLOCK["now"] = dt.datetime(2026, 3, 4, 6, 0, tzinfo=dt.UTC)
        result = self.take(
            clinician,
            {
                "kind": "UNAVAILABLE",
                "date": "2026-03-04",
                "startTime": "08:00",
                "endTime": "12:00",
                "reason": "Called away",
            },
            context=staff_context(),
        )
        assert result["statusCode"] == 201, result["body"]
        assert appointment(booked["appointmentId"])["state"] == "DISRUPTED"

    def test_the_desk_cannot_book_leave_for_a_clinician(self, wired):
        _repo, clinician = wired
        result = self.take(
            clinician,
            {"kind": "LEAVE", "date": "2026-03-04", "reason": "x"},
            context=staff_context(),
        )
        assert result["statusCode"] == 403

    def test_a_reason_is_required(self, wired):
        _repo, clinician = wired
        assert self.take(clinician, {"kind": "BLOCK", "date": "2026-03-04"})["statusCode"] == 400

    def test_time_already_past_cannot_be_taken(self, wired):
        _repo, clinician = wired
        result = self.take(clinician, {"kind": "BLOCK", "date": "2026-02-27", "reason": "x"})
        assert result["statusCode"] == 400

    def test_a_disrupted_visit_given_a_new_time_is_booked_again(self, wired):
        _repo, clinician = wired
        booked = book(clinician)
        self.take(clinician, {"kind": "LEAVE", "date": "2026-03-04", "reason": "Unwell"})
        moved = booking_service.handler(
            {
                "httpMethod": "POST",
                "resource": "/appointments/{id}/reschedule",
                "pathParameters": {"id": booked["appointmentId"]},
                "body": json.dumps({"startAt": "2026-03-05T09:00:00Z"}),
                "requestContext": {"authorizer": patient_context()},
            },
            None,
        )
        assert moved["statusCode"] == 200, moved["body"]
        assert body_of(moved)["state"] == "BOOKED"

    def test_given_back_the_time_is_offered_again(self, wired):
        _repo, clinician = wired
        taken = body_of(
            self.take(
                clinician,
                {
                    "kind": "BLOCK",
                    "date": "2026-03-04",
                    "startTime": "09:00",
                    "endTime": "11:00",
                    "reason": "Meeting",
                },
            )
        )
        read = body_of(
            call("GET", "/clinicians/{id}/availability", clinician, context=staff_context())
        )
        assert [t["groupId"] for t in read["timeOff"]] == [taken["groupId"]]
        back = call(
            "DELETE",
            "/clinicians/{id}/time-off/{groupId}",
            clinician,
            context=manager_context(),
            extra={"groupId": taken["groupId"]},
        )
        assert back["statusCode"] == 200, back["body"]
        assert "2026-03-04T08:00:00Z" in slots(clinician, "2026-03-04")


class TestNobodyIsForgotten:
    """What happens to the visits inside time taken away, however they got there."""

    LEAVE = {"kind": "LEAVE", "date": "2026-03-04", "reason": "Unwell"}

    def take(self, clinician, body, *, context=None):
        return call(
            "POST",
            "/clinicians/{id}/time-off",
            clinician,
            context=context or manager_context(),
            body=body,
        )

    def move(self, appointment_id, start):
        return booking_service.handler(
            {
                "httpMethod": "POST",
                "resource": "/appointments/{id}/reschedule",
                "pathParameters": {"id": appointment_id},
                "body": json.dumps({"startAt": start}),
                "requestContext": {"authorizer": patient_context()},
            },
            None,
        )

    def test_a_visit_moved_before_is_disrupted_too(self, wired):
        _repo, clinician = wired
        booked = book(clinician)["appointmentId"]
        assert self.move(booked, "2026-03-04T10:00:00Z")["statusCode"] == 200
        taken = body_of(self.take(clinician, self.LEAVE))
        assert [a["appointmentId"] for a in taken["disrupted"]] == [booked]
        assert taken["unchanged"] == []
        assert appointment(booked)["state"] == "DISRUPTED"

    def test_a_visit_already_over_is_left_alone(self, wired):
        _repo, clinician = wired
        booked = book(clinician)["appointmentId"]
        CLOCK["now"] = dt.datetime(2026, 3, 4, 12, 0, tzinfo=dt.UTC)
        assert body_of(self.take(clinician, self.LEAVE))["disrupted"] == []
        assert appointment(booked)["state"] == "BOOKED"

    def test_a_page_left_open_cannot_book_into_leave(self, wired):
        _repo, clinician = wired
        self.take(clinician, self.LEAVE)
        result = booking_service.handler(
            {
                "httpMethod": "POST",
                "resource": "/appointments",
                "body": json.dumps(
                    {
                        "appointmentTypeId": TYPE_ID,
                        "clinicianProfileId": clinician,
                        "startAt": START,
                    }
                ),
                "requestContext": {"authorizer": patient_context()},
            },
            None,
        )
        assert result["statusCode"] == 409
        assert body_of(result)["detail"]["rule"] == "CLINICIAN_NOT_WORKING"

    def test_nor_move_into_it(self, wired):
        _repo, clinician = wired
        booked = book(clinician, start="2026-03-05T09:00:00Z")["appointmentId"]
        self.take(clinician, self.LEAVE)
        assert self.move(booked, START)["statusCode"] == 409

    def test_cancelling_because_the_doctor_is_away_costs_nothing_however_late(self, wired):
        _repo, clinician = wired
        booked = book(clinician)["appointmentId"]
        CLOCK["now"] = dt.datetime(2026, 3, 4, 7, 0, tzinfo=dt.UTC)
        self.take(clinician, self.LEAVE)
        assert appointment(booked)["cancellationPreview"]["entitlement"] == "FULL"
        CLOCK["now"] = dt.datetime(2026, 3, 4, 9, 0, tzinfo=dt.UTC)
        cancelled = cancel(booked)
        assert cancelled["statusCode"] == 200, cancelled["body"]
        assert body_of(cancelled)["entitlement"] == "FULL"

    def test_the_visits_inside_are_counted_before_anything_is_taken(self, wired):
        _repo, clinician = wired
        book(clinician)

        def inside(**asked):
            event = {
                "httpMethod": "GET",
                "resource": "/clinicians/{id}/availability",
                "pathParameters": {"id": clinician},
                "queryStringParameters": asked,
                "requestContext": {"authorizer": staff_context()},
            }
            return body_of(availability_service.handler(event, None))["visitsInside"]

        whole = {"from": "2026-03-04", "to": "2026-03-04"}
        assert inside(**whole) == 1
        assert inside(**whole, startTime="13:00", endTime="15:00") == 0

    def test_a_patient_already_here_is_named_when_their_doctor_goes(self, wired):
        """Nobody was told while they went on waiting (2026-12-25)."""
        _repo, clinician = wired
        booked = book(clinician)
        CLOCK["now"] = dt.datetime(2026, 3, 4, 7, 50, tzinfo=dt.UTC)
        booking_service.handler(
            {
                "httpMethod": "POST",
                "resource": "/appointments/{id}/arrive",
                "pathParameters": {"id": booked["appointmentId"]},
                "body": None,
                "requestContext": {"authorizer": staff_context()},
            },
            None,
        )
        # Their time has come and gone, and they still sit there.
        CLOCK["now"] = dt.datetime(2026, 3, 4, 8, 40, tzinfo=dt.UTC)
        away = {"date": "2026-03-04", "startTime": "09:30", "endTime": "12:00", "reason": "Unwell"}
        blocked = self.take(clinician, {**away, "kind": "BLOCK"})
        assert blocked["statusCode"] == 409
        taken = body_of(
            self.take(clinician, {**away, "kind": "UNAVAILABLE"}, context=staff_context())
        )
        assert [v["appointmentId"] for v in taken["unchanged"]] == [booked["appointmentId"]]
        assert taken["disrupted"] == []

    def test_the_same_leave_is_recorded_once(self, wired):
        _repo, clinician = wired
        assert self.take(clinician, self.LEAVE)["statusCode"] == 201
        again = self.take(clinician, self.LEAVE)
        assert again["statusCode"] == 409
        assert body_of(again)["detail"]["rule"] == "ALREADY_OFF"

    def test_the_desk_undoes_what_the_desk_may_do(self, wired):
        _repo, clinician = wired

        def undo(taken):
            return call(
                "DELETE",
                "/clinicians/{id}/time-off/{groupId}",
                clinician,
                context=staff_context(),
                extra={"groupId": body_of(taken)["groupId"]},
            )["statusCode"]

        CLOCK["now"] = dt.datetime(2026, 3, 4, 6, 0, tzinfo=dt.UTC)
        away = {"kind": "UNAVAILABLE", "date": "2026-03-04", "reason": "Wrong name picked"}
        assert undo(self.take(clinician, away, context=staff_context())) == 200
        assert undo(self.take(clinician, self.LEAVE)) == 403


class TestWhoDecides:
    """ADR 0032: the unit manager decides hours and leave, a doctor does not."""

    TODAY = "2026-03-01"

    def off(self, clinician, body, context):
        return call("POST", "/clinicians/{id}/time-off", clinician, context=context, body=body)

    def read(self, clinician, context):
        return body_of(call("GET", "/clinicians/{id}/availability", clinician, context=context))

    def test_a_clinician_cannot_change_their_own_week(self, wired):
        _repo, clinician = wired
        result = call(
            "PUT",
            "/clinicians/{id}/hours",
            clinician,
            context=clinician_context(clinician),
            body={"days": {"2": {"start": "10:00", "end": "12:00"}}},
        )
        assert result["statusCode"] == 403

    @pytest.mark.parametrize("kind", ["LEAVE", "BLOCK"])
    def test_a_clinician_cannot_take_leave_or_block_time(self, wired, kind):
        _repo, clinician = wired
        body = {"kind": kind, "date": self.TODAY, "reason": "x"}
        assert self.off(clinician, body, clinician_context(clinician))["statusCode"] == 403

    def test_a_manager_of_another_unit_cannot_either(self, wired):
        _repo, clinician = wired
        body = {"kind": "LEAVE", "date": self.TODAY, "reason": "x"}
        elsewhere = manager_context(clinicId="c-elsewhere")
        assert self.off(clinician, body, elsewhere)["statusCode"] == 403

    def test_a_clinician_who_falls_ill_says_so_today_and_takes_it_back(self, wired):
        _repo, clinician = wired
        own = clinician_context(clinician)
        taken = self.off(
            clinician, {"kind": "UNAVAILABLE", "date": self.TODAY, "reason": "Unwell"}, own
        )
        assert taken["statusCode"] == 201, taken["body"]
        back = call(
            "DELETE",
            "/clinicians/{id}/time-off/{groupId}",
            clinician,
            context=own,
            extra={"groupId": body_of(taken)["groupId"]},
        )
        assert back["statusCode"] == 200, back["body"]

    @pytest.mark.parametrize("who", ["clinician", "desk"])
    @pytest.mark.parametrize(
        "days", [{"date": "2026-03-03"}, {"from": "2026-03-01", "to": "2026-03-20"}]
    )
    def test_an_absence_past_today_is_leave_by_another_name(self, wired, who, days):
        _repo, clinician = wired
        context = clinician_context(clinician) if who == "clinician" else staff_context()
        body = {"kind": "UNAVAILABLE", "reason": "x", **days}
        assert self.off(clinician, body, context)["statusCode"] == 403
        assert self.off(clinician, body, manager_context())["statusCode"] == 201

    def test_a_clinician_reports_nobody_but_themselves(self, wired):
        _repo, clinician = wired
        body = {"kind": "UNAVAILABLE", "date": self.TODAY, "reason": "x"}
        colleague = clinician_context("s-somebody-else")
        assert self.off(clinician, body, colleague)["statusCode"] == 403

    def test_a_clinician_cannot_undo_what_the_manager_recorded(self, wired):
        _repo, clinician = wired
        taken = body_of(
            self.off(
                clinician,
                {"kind": "UNAVAILABLE", "date": "2026-03-04", "reason": "Training"},
                manager_context(),
            )
        )
        back = call(
            "DELETE",
            "/clinicians/{id}/time-off/{groupId}",
            clinician,
            context=clinician_context(clinician),
            extra={"groupId": taken["groupId"]},
        )
        assert back["statusCode"] == 403

    def test_the_answer_says_whom_to_ask(self, wired):
        repo, clinician = wired
        own = self.read(clinician, clinician_context(clinician))
        assert own["managers"] == []
        for staff_id, person_id, status in (
            ("s-man", "p-man", "ACTIVE"),
            ("s-gone", "p-gone", "SUSPENDED"),
        ):
            repo.put(
                keys.staff_membership(TENANT, staff_id),
                {
                    "type": "STAFF_MEMBERSHIP",
                    "staffMembershipId": staff_id,
                    "personId": person_id,
                    "tenantId": TENANT,
                    "clinicId": DOUALA,
                    "roles": ["CLINIC_MANAGER"],
                    "status": status,
                    "directoryKey": staff_list_key(TENANT),
                    "directorySort": staff_id,
                },
            )
            repo.put(
                keys.person(person_id),
                {"personId": person_id, "givenName": "Chantal", "familyName": person_id},
            )
        assert self.read(clinician, clinician_context(clinician))["managers"] == ["Chantal p-man"]


class TestHoursUnderBookedVisits:
    """Decision 20: the hours are saved, and the visits they leave outside are named."""

    def save(self, clinician, days):
        return body_of(
            call(
                "PUT",
                "/clinicians/{id}/hours",
                clinician,
                context=manager_context(),
                body={"days": days},
            )
        )

    def read(self, clinician, context=None):
        return body_of(
            call(
                "GET",
                "/clinicians/{id}/availability",
                clinician,
                context=context or manager_context(),
            )
        )["visitsOutside"]

    def test_a_visit_the_new_hours_do_not_cover_is_named_until_it_is_dealt_with(self, wired):
        _repo, clinician = wired
        booked = book(clinician)
        assert self.read(clinician) == []
        saved = self.save(clinician, {"2": {"start": "10:00", "end": "12:00"}})
        assert [v["reference"] for v in saved["visitsOutside"]] == [booked["reference"]]
        # It stands, and it is still listed the next time the page opens.
        assert appointment(booked["appointmentId"])["state"] == "BOOKED"
        assert [v["appointmentId"] for v in self.read(clinician)] == [booked["appointmentId"]]
        assert "patientName" not in saved["visitsOutside"][0]
        cancel(booked["appointmentId"])
        assert self.read(clinician) == []

    def test_a_visit_that_would_run_past_the_end_is_outside_too(self, wired):
        _repo, clinician = wired
        book(clinician)
        assert self.save(clinician, {"2": {"start": "08:00", "end": "09:10"}})["visitsOutside"]

    def test_a_visit_still_inside_is_not_named(self, wired):
        _repo, clinician = wired
        book(clinician)
        assert (
            self.save(clinician, {"2": {"start": "08:00", "end": "12:00"}})["visitsOutside"] == []
        )

    def test_a_colleague_is_not_shown_another_doctors_visits(self, wired):
        _repo, clinician = wired
        book(clinician)
        self.save(clinician, {"2": {"start": "10:00", "end": "12:00"}})
        assert self.read(clinician, clinician_context("s-somebody-else")) == []
        assert len(self.read(clinician, clinician_context(clinician))) == 1
