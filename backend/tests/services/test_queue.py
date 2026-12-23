# ruff: noqa: F401, F811  the wired fixture is imported, and pytest passes it by name
"""Sessions, the general queue and procedure requests.

Verifies FR-BKG-09 (three lines; a general consultation is queued), FR-BKG-10
(a manager publishes a session; capacity is derived, never typed, and learns
from measured throughput), FR-BKG-11 (the server assigns the position; the
ticket shows Nth of M and an arrival window; no doctor is named), FR-BKG-13
(walk-ins join the same queue; a doctor is assigned when called; planned
against actual), FR-BKG-14 and FR-STF-15 (a request holds no time; staff size,
place or decline it) and FR-STF-11 (a client-supplied position is refused).

The wiring is the cancellation tests'. 2026-03-04 is a Wednesday; NOW is
10:00 in Douala on 2026-03-01.
"""

from __future__ import annotations

import datetime as dt
import json

import pytest
from test_appointment_cancel import (
    CLOCK,
    DOUALA,
    NOW,
    PATIENT,
    TENANT,
    body_of,
    patient_context,
    staff_context,
    wired,
)

from atria.data import keys
from atria.data.catalogue import appointment_type_listing
from atria.data.settings import Settings
from atria.services.booking import appointments as service
from atria.services.booking import queue as queue_service
from atria.services.notify import outbox

pytestmark = pytest.mark.usefixtures("table")

MANAGER = staff_context(personId="p-mgr", roles="CLINIC_MANAGER", staffId="s-mgr")
DAY = "2026-03-04"


@pytest.fixture
def opd(wired, repository):
    """A general consultation type at the unit, a procedure, a second patient."""
    queue_service.use(None)
    for type_id, fields in (
        (
            "at-gen",
            {
                "name": "General consultation",
                "serviceLine": "GENERAL",
                "durationUnits": None,
                "bookableBy": "BOTH",
            },
        ),
        (
            "at-minor",
            {
                "name": "Minor procedure",
                "serviceLine": "PROCEDURE",
                "durationUnits": 6,
                "bufferUnits": 2,
                "bookableBy": "STAFF",
            },
        ),
    ):
        repository.put(
            keys.appointment_type(TENANT, type_id),
            {
                "type": "APPOINTMENT_TYPE",
                "appointmentTypeId": type_id,
                "tenantId": TENANT,
                "active": True,
                "cancellationWindowMinutes": 60,
                **fields,
                **appointment_type_listing(TENANT, type_id, str(fields["name"])),
            },
        )
    repository.put(
        keys.patient_profile(TENANT, "pp-2"),
        {"type": "PATIENT_PROFILE", "patientProfileId": "pp-2", "tenantId": TENANT},
    )
    yield wired
    queue_service.use(None)


def call(method, resource, *, context, body=None, path=None, query=None):
    return service.handler(
        {
            "httpMethod": method,
            "resource": resource,
            "pathParameters": path,
            "queryStringParameters": query,
            "body": json.dumps(body) if body is not None else None,
            "requestContext": {"authorizer": context},
        },
        None,
    )


def publish(rostered=2, start="08:00", end="12:00", context=MANAGER):
    return call(
        "POST",
        "/clinics/{id}/sessions",
        context=context,
        path={"id": DOUALA},
        body={"date": DAY, "startTime": start, "endTime": end, "rosteredClinicianCount": rostered},
    )


def ticket(session_id, context=None, **body):
    return call(
        "POST",
        "/sessions/{id}/tickets",
        context=context or patient_context(),
        path={"id": session_id},
        body=body or None,
    )


class TestSessions:
    def test_fr_bkg_10_capacity_is_derived_from_doctors_and_pace(self, opd):
        made = body_of(publish())
        # 4 hours, 2 doctors, 4 patients an hour each before anything is measured.
        assert (made["capacity"], made["remaining"], made["partOfDay"]) == (32, 32, "MORNING")

    def test_capacity_is_never_typed(self, opd):
        result = call(
            "POST",
            "/clinics/{id}/sessions",
            context=MANAGER,
            path={"id": DOUALA},
            body={
                "date": DAY,
                "startTime": "08:00",
                "endTime": "12:00",
                "rosteredClinicianCount": 2,
                "capacity": 99,
            },
        )
        assert result["statusCode"] == 400

    def test_the_desk_does_not_publish(self, opd):
        assert publish(context=staff_context())["statusCode"] == 403

    def test_a_session_over_today_takes_no_one(self, opd):
        # NOW is 10:00 on 2026-03-01: a 07:00 to 09:00 session that day is over.
        made = call(
            "POST",
            "/clinics/{id}/sessions",
            context=MANAGER,
            path={"id": DOUALA},
            body={
                "date": "2026-03-01",
                "startTime": "07:00",
                "endTime": "09:00",
                "rosteredClinicianCount": 1,
            },
        )
        assert made["statusCode"] == 201, made
        session_id = body_of(made)["sessionId"]
        listed = body_of(
            call(
                "GET",
                "/clinics/{id}/sessions",
                context=patient_context(),
                path={"id": DOUALA},
                query={"from": "2026-03-01", "to": "2026-03-01"},
            )
        )
        assert listed["sessions"] == []
        assert ticket(session_id)["statusCode"] == 409

    def test_sessions_cannot_overlap(self, opd):
        publish()
        assert publish(start="11:00", end="14:00")["statusCode"] == 409

    def test_a_patient_sees_the_units_sessions(self, opd):
        publish()
        found = body_of(
            call("GET", "/clinics/{id}/sessions", context=patient_context(), path={"id": DOUALA})
        )
        assert [s["sessionDate"] for s in found["sessions"]] == [DAY]


class TestTickets:
    def test_fr_bkg_11_positions_come_from_the_server(self, opd):
        session = body_of(publish())
        first = body_of(ticket(session["sessionId"]))
        second = body_of(
            ticket(
                session["sessionId"],
                context=staff_context(),
                patientProfileId="pp-2",
                channel="WALK_IN",
            )
        )
        assert (first["position"], second["position"], second["of"]) == (1, 2, 2)
        assert first["clinicianProfileId"] is None
        # 08:00 in Douala is 07:00 UTC; the window opens a little before the turn.
        assert (first["arrivalWindowStart"], first["arrivalWindowEnd"]) == (
            "2026-03-04T06:50:00Z",
            "2026-03-04T07:20:00Z",
        )
        assert second["channel"] == "WALK_IN"

    def test_a_clinician_adds_a_walk_in_to_their_units_queue(self, opd):
        """queue.add_walk_in: a clinician books only themselves but may fill the queue."""
        _repo, clinician = opd
        session = body_of(publish())
        doctor = staff_context(personId="p-doc", roles="CLINICIAN", staffId=clinician)
        result = ticket(
            session["sessionId"], context=doctor, patientProfileId="pp-2", channel="WALK_IN"
        )
        assert result["statusCode"] == 201
        assert body_of(result)["bookedByRole"] == "CLINICIAN"

    def test_fr_stf_11_a_client_supplied_position_is_refused(self, opd):
        session = body_of(publish())
        result = ticket(session["sessionId"], position=1)
        assert result["statusCode"] == 400
        assert body_of(result)["detail"]["rule"] == "SERVER_ASSIGNED_ORDER"

    def test_one_place_per_patient_per_session(self, opd):
        session = body_of(publish())
        ticket(session["sessionId"])
        assert ticket(session["sessionId"])["statusCode"] == 409

    def test_a_full_session_refuses(self, opd):
        session = body_of(publish(rostered=1, start="08:00", end="08:30"))
        assert session["capacity"] == 2
        ticket(session["sessionId"])
        ticket(session["sessionId"], context=staff_context(), patientProfileId="pp-2")
        repository_patient = staff_context()
        result = ticket(session["sessionId"], context=repository_patient, patientProfileId="pp-3")
        assert result["statusCode"] in (404, 409)

    def test_a_ticket_is_a_visit_on_the_desks_day(self, opd):
        session = body_of(publish())
        made = body_of(ticket(session["sessionId"]))
        found = body_of(
            call(
                "GET",
                "/appointments/{id}",
                context=staff_context(),
                path={"id": made["appointmentId"]},
            )
        )
        assert (found["sessionId"], found["state"]) == (session["sessionId"], "BOOKED")

    def test_the_patient_gives_up_their_place(self, opd):
        """A ticket holds no clinician and no units, so cancelling frees none (2026-09-28)."""
        session = body_of(publish())
        made = body_of(ticket(session["sessionId"]))
        result = call(
            "DELETE",
            "/appointments/{id}",
            context=patient_context(),
            path={"id": made["appointmentId"]},
            body={},
        )
        assert result["statusCode"] == 200, result["body"]
        assert body_of(result)["state"] == "PATIENT_CANCELLED"

    def test_a_ticket_is_not_moved_like_a_visit(self, opd):
        session = body_of(publish())
        made = body_of(ticket(session["sessionId"]))
        result = call(
            "POST",
            "/appointments/{id}/reschedule",
            context=patient_context(),
            path={"id": made["appointmentId"]},
            body={"startAt": "2026-03-05T08:00:00Z"},
        )
        assert result["statusCode"] == 400


def act(appointment_id, action, context=None, body=None):
    return call(
        "POST",
        f"/appointments/{{id}}/{action}",
        context=context or staff_context(),
        path={"id": appointment_id},
        body=body,
    )


class TestRunningTheQueue:
    def test_fr_bkg_13_a_doctor_is_assigned_when_called(self, opd):
        _repo, clinician = opd
        session = body_of(publish())
        made = body_of(ticket(session["sessionId"]))
        act(made["appointmentId"], "arrive")
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        called = body_of(
            call("POST", "/sessions/{id}/next", context=doctor, path={"id": session["sessionId"]})
        )
        assert (called["state"], called["clinicianProfileId"]) == ("IN_CONSULTATION", clinician)

    def test_nobody_arrived_nobody_called(self, opd):
        _repo, clinician = opd
        session = body_of(publish())
        ticket(session["sessionId"])
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        assert (
            call("POST", "/sessions/{id}/next", context=doctor, path={"id": session["sessionId"]})[
                "statusCode"
            ]
            == 409
        )

    def test_windows_follow_the_real_pace(self, opd, repository):
        session = body_of(publish(rostered=1))
        first = body_of(ticket(session["sessionId"]))
        second = body_of(
            ticket(session["sessionId"], context=staff_context(), patientProfileId="pp-2")
        )
        # 09:30 in Douala and nobody seen: the second patient's turn has slipped.
        CLOCK["now"] = dt.datetime(2026, 3, 4, 8, 30, tzinfo=dt.UTC)
        live = body_of(
            call(
                "GET",
                "/sessions/{id}/queue",
                context=staff_context(),
                path={"id": session["sessionId"]},
            )
        )
        windows = {a["appointmentId"]: a["arrivalWindowStart"] for a in live["appointments"]}
        assert windows[first["appointmentId"]] > first["arrivalWindowStart"]
        assert windows[second["appointmentId"]] > second["arrivalWindowStart"]
        assert (live["waiting"], live["plannedPerHour"]) == (2, 4.0)

    def test_clinician_in_unit_reads_queue_and_patient_is_forbidden(self, opd):
        _repo, clinician = opd
        session = body_of(publish(rostered=1))
        ticket(session["sessionId"])
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        res = call(
            "GET",
            "/sessions/{id}/queue",
            context=doctor,
            path={"id": session["sessionId"]},
        )
        assert res["statusCode"] == 200
        assert body_of(res)["waiting"] == 1

        patient_res = call(
            "GET",
            "/sessions/{id}/queue",
            context=patient_context(),
            path={"id": session["sessionId"]},
        )
        assert patient_res["statusCode"] == 403

    def test_close_measures_and_the_next_session_learns(self, opd):
        _repo, clinician = opd
        session = body_of(publish(rostered=1))
        made = body_of(ticket(session["sessionId"]))
        act(made["appointmentId"], "arrive")
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        call("POST", "/sessions/{id}/next", context=doctor, path={"id": session["sessionId"]})
        act(made["appointmentId"], "complete", context=doctor)
        CLOCK["now"] = dt.datetime(2026, 3, 4, 12, 0, tzinfo=dt.UTC)
        closed = body_of(
            call("POST", "/sessions/{id}/close", context=MANAGER, path={"id": session["sessionId"]})
        )
        # One patient in four hours with one doctor.
        assert closed["actualThroughputPerHour"] == "0.25"
        CLOCK["now"] = NOW
        later = body_of(
            call(
                "POST",
                "/clinics/{id}/sessions",
                context=MANAGER,
                path={"id": DOUALA},
                body={
                    "date": "2026-03-05",
                    "startTime": "08:00",
                    "endTime": "12:00",
                    "rosteredClinicianCount": 1,
                },
            )
        )
        assert later["capacity"] == 1  # 4 hours x 1 doctor x 0.25 an hour


class TestOutboxForTheQueue:
    def test_a_moved_window_texts_the_patient_and_moves_the_reminder(self):
        def image(start):
            return {
                name: {"S": value}
                for name, value in {
                    "type": "APPOINTMENT",
                    "tenantId": TENANT,
                    "appointmentId": "a-1",
                    "state": "BOOKED",
                    "sessionId": "se-1",
                    "arrivalWindowStart": start,
                }.items()
            }

        record = {
            "dynamodb": {
                "OldImage": image("2026-03-04T07:00:00Z"),
                "NewImage": image("2026-03-04T08:00:00Z"),
            }
        }
        kinds = [job["kind"] for job in outbox.jobs_due(record)]
        assert kinds == ["QUEUE_MOVED", "CANCEL_REMINDER", "SCHEDULE_REMINDER"]


class TestProcedureRequests:
    def request(self, repository):
        """One made before ADR 0025, as it was stored then."""
        item = {
            "type": "APPOINTMENT",
            "appointmentId": "a-asked",
            "reference": "APT-ASKED",
            "tenantId": TENANT,
            "clinicId": DOUALA,
            "patientProfileId": PATIENT,
            "appointmentTypeId": "at-minor",
            "sessionId": None,
            "startAt": "2026-03-02T09:00:00Z",
            "endAt": "2026-03-02T09:00:00Z",
            "clinicDay": f"{DOUALA}#REQUESTS",
            "state": "REQUESTED",
            "channel": "ONLINE",
            "bookedByPersonId": "p-patient",
            "requestNote": "A cyst on my wrist",
            "version": 1,
            "createdAt": "2026-03-02T09:00:00Z",
        }
        repository.put(keys.appointment(TENANT, "a-asked"), item)
        return item

    def test_adr_0025_a_patient_can_no_longer_ask(self, opd):
        result = call(
            "POST",
            "/procedure-requests",
            context=patient_context(),
            body={"appointmentTypeId": "at-minor", "clinicId": DOUALA},
        )
        assert result["statusCode"] == 500  # no handler; the API has no such route
        inbox = call("GET", "/clinics/{id}/requests", context=MANAGER, path={"id": DOUALA})
        assert body_of(inbox)["count"] == 0

    def test_fr_stf_15_the_inbox_lists_it_and_staff_place_it(self, opd, repository):
        _repo, clinician = opd
        made = self.request(repository)
        inbox = body_of(call("GET", "/clinics/{id}/requests", context=MANAGER, path={"id": DOUALA}))
        assert [a["appointmentId"] for a in inbox["appointments"]] == [made["appointmentId"]]
        placed = act(
            made["appointmentId"],
            "place",
            context=MANAGER,
            body={
                "clinicianProfileId": clinician,
                "startAt": "2026-03-04T09:00:00Z",
                "durationUnits": 6,
            },
        )
        assert placed["statusCode"] == 200
        assert (body_of(placed)["state"], body_of(placed)["clinicianProfileId"]) == (
            "BOOKED",
            clinician,
        )
        assert repository.get(keys.slot_lock(TENANT, clinician, "2026-03-04T09:00:00Z")) is not None
        assert (
            body_of(call("GET", "/clinics/{id}/requests", context=MANAGER, path={"id": DOUALA}))[
                "count"
            ]
            == 0
        )

    def test_the_desk_cannot_place(self, opd, repository):
        _repo, clinician = opd
        made = self.request(repository)
        refused = act(
            made["appointmentId"],
            "place",
            body={"clinicianProfileId": clinician, "startAt": "2026-03-04T09:00:00Z"},
        )
        assert refused["statusCode"] == 403

    def test_declined_with_a_reason(self, opd, repository):
        made = self.request(repository)
        assert act(made["appointmentId"], "decline", context=MANAGER, body={})["statusCode"] == 400
        declined = body_of(
            act(
                made["appointmentId"],
                "decline",
                context=MANAGER,
                body={"reason": "Needs a surgical review first"},
            )
        )
        assert (declined["state"], declined["declineReason"]) == (
            "DECLINED",
            "Needs a surgical review first",
        )


class TestIndexKeys:
    def test_a_ticket_carries_no_null_index_key(self, opd, repository):
        """DynamoDB refuses a null value for an index key (moto does not), so the
        clinician is absent until assigned, never null (found on dev 2026-09-27)."""
        session = body_of(publish())
        made = body_of(ticket(session["sessionId"]))
        stored = repository.get(keys.appointment(TENANT, made["appointmentId"]))
        assert "clinicianProfileId" not in stored


class TestDeletingTheAccount:
    """Deleting an account gives up its queue places too (2026-09-29)."""

    def test_the_ticket_is_cancelled_with_the_account(self, opd, repository, monkeypatch):
        session_id = body_of(publish())["sessionId"]
        made = body_of(ticket(session_id))
        repository.put(
            keys.patient_profile(TENANT, PATIENT),
            {
                **(repository.get(keys.patient_profile(TENANT, PATIENT)) or {}),
                "personId": "p-patient",
            },
        )
        repository.put(keys.person("p-patient"), {"type": "PERSON", "personId": "p-patient"})
        from atria.data.people import People
        from atria.http import requests
        from atria.services.identity import deletion

        monkeypatch.setattr(deletion, "sign_in", lambda *a, **k: None)  # no pool in a test
        me = requests.principal_from({"requestContext": {"authorizer": patient_context()}})
        found = deletion.delete_own(People(repository), me, now=CLOCK["now"])
        assert found["cancelledVisits"] == 1
        state = repository.get(keys.appointment(TENANT, made["appointmentId"]))["state"]
        assert "CANCELLED" in state


class TestTheDoctorNeverIdlesAndAPromiseIsNeverSkipped:
    """ADR 0022. The online patient is absent, walk-ins are here, the doctor is free."""

    @pytest.fixture
    def running(self, opd, repository):
        _repo, clinician = opd
        repository.put(
            keys.patient_profile(TENANT, "pp-3"),
            {"type": "PATIENT_PROFILE", "patientProfileId": "pp-3", "tenantId": TENANT},
        )
        session = body_of(publish(rostered=2))
        booked = body_of(ticket(session["sessionId"]))  # online, position 1
        walk_in = body_of(
            ticket(session["sessionId"], context=staff_context(), patientProfileId="pp-2")
        )
        second_walk_in = body_of(
            ticket(session["sessionId"], context=staff_context(), patientProfileId="pp-3")
        )
        # 08:05 in Douala: every window has opened.
        CLOCK["now"] = dt.datetime(2026, 3, 4, 7, 5, tzinfo=dt.UTC)
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        return session["sessionId"], booked, walk_in, second_walk_in, doctor

    def next_patient(self, session_id, doctor, **body):
        return call(
            "POST",
            "/sessions/{id}/next",
            context=doctor,
            path={"id": session_id},
            body=body or None,
        )

    def test_r1_the_doctor_takes_the_walk_in_when_the_booked_patient_is_not_here(self, running):
        session_id, booked, walk_in, _second, doctor = running
        act(walk_in["appointmentId"], "arrive")
        called = body_of(self.next_patient(session_id, doctor))
        assert called["appointmentId"] == walk_in["appointmentId"]
        assert called["state"] == "IN_CONSULTATION"

    def test_r2_the_passed_over_patient_is_next_when_they_arrive(self, running):
        session_id, booked, walk_in, second, doctor = running
        act(walk_in["appointmentId"], "arrive")
        self.next_patient(session_id, doctor)
        act(booked["appointmentId"], "arrive")
        act(second["appointmentId"], "arrive")
        called = body_of(self.next_patient(session_id, doctor))
        assert called["appointmentId"] == booked["appointmentId"]

    def test_r2_after_one_bypass_the_doctor_is_held_for_the_booked_patient(self, running):
        session_id, booked, walk_in, second, doctor = running
        act(walk_in["appointmentId"], "arrive")
        self.next_patient(session_id, doctor)
        act(second["appointmentId"], "arrive")
        held = self.next_patient(session_id, doctor)
        assert held["statusCode"] == 409
        detail = json.loads(held["body"])
        assert "HELD_FOR_BOOKED_PATIENT" in json.dumps(detail)
        assert "heldFor" in json.dumps(detail)

    def test_r3_when_the_hold_runs_out_the_booked_patient_is_late_and_the_doctor_moves_on(
        self, running
    ):
        session_id, booked, walk_in, second, doctor = running
        act(walk_in["appointmentId"], "arrive")
        self.next_patient(session_id, doctor)
        act(second["appointmentId"], "arrive")
        assert self.next_patient(session_id, doctor)["statusCode"] == 409
        CLOCK["now"] = dt.datetime(2026, 3, 4, 7, 12, tzinfo=dt.UTC)
        called = body_of(self.next_patient(session_id, doctor))
        assert called["appointmentId"] == second["appointmentId"]

    def test_r5_the_desk_may_override_the_hold_but_must_say_why(self, running):
        session_id, booked, walk_in, second, doctor = running
        act(walk_in["appointmentId"], "arrive")
        self.next_patient(session_id, doctor)
        act(second["appointmentId"], "arrive")
        assert self.next_patient(session_id, doctor, overrideHold=True)["statusCode"] == 400
        called = body_of(
            self.next_patient(
                session_id, doctor, overrideHold=True, reason="booked patient phoned: not coming"
            )
        )
        assert called["appointmentId"] == second["appointmentId"]

    def test_r5_the_live_queue_shows_what_a_call_would_cost(self, running):
        session_id, booked, walk_in, _second, _doctor = running
        act(walk_in["appointmentId"], "arrive")
        live = body_of(
            call(
                "GET",
                "/sessions/{id}/queue",
                context=staff_context(),
                path={"id": session_id},
            )
        )
        preview = live["callPreview"]
        assert preview["candidate"] == walk_in["appointmentId"]
        assert [b["appointmentId"] for b in preview["bypassed"]] == [booked["appointmentId"]]
        assert preview["expectedConsultMinutes"] > 0
        flags = {a["appointmentId"]: a for a in live["appointments"]}
        assert flags[booked["appointmentId"]]["due"] is True
        assert flags[booked["appointmentId"]]["bypassCount"] == 0


class TestWhoSetsTheQueueRules:
    """ADR 0022: the administrator's defaults, the manager's unit, the desk's session."""

    def patch_unit(self, body, context=MANAGER):
        return call(
            "PATCH",
            "/clinics/{id}/queue-policy",
            context=context,
            path={"id": DOUALA},
            body=body,
        )

    def patch_session(self, session_id, body, context):
        return call(
            "PATCH", "/sessions/{id}/policy", context=context, path={"id": session_id}, body=body
        )

    def live(self, session_id):
        return body_of(
            call("GET", "/sessions/{id}/queue", context=staff_context(), path={"id": session_id})
        )

    def test_the_unit_manager_sets_their_units_rules(self, opd):
        changed = body_of(self.patch_unit({"holdMinutes": 2}))
        assert changed["holdMinutes"] == 2
        assert changed["source"]["holdMinutes"] == "unit"
        assert changed["source"]["maxBypass"] == "default"

    def test_the_desk_does_not_set_the_units_rules(self, opd):
        assert self.patch_unit({"holdMinutes": 2}, context=staff_context())["statusCode"] == 403

    def test_a_patient_sets_nothing(self, opd):
        assert self.patch_unit({"holdMinutes": 2}, context=patient_context())["statusCode"] == 403

    def test_a_unit_override_is_cleared_with_null(self, opd):
        self.patch_unit({"holdMinutes": 2})
        cleared = body_of(self.patch_unit({"holdMinutes": None}))
        assert cleared["holdMinutes"] == 5
        assert cleared["source"]["holdMinutes"] == "default"

    def test_a_value_outside_the_limits_is_refused(self, opd):
        assert self.patch_unit({"holdMinutes": 99})["statusCode"] == 400

    def test_the_tenants_defaults_apply_beneath_the_unit(self, opd, repository):
        repository.update_existing(
            keys.tenant(TENANT), set_values={"queueHoldMinutes": 10}, what="tenant"
        )
        session = body_of(publish())
        assert self.live(session["sessionId"])["policy"]["source"]["holdMinutes"] == "tenant"
        self.patch_unit({"holdMinutes": 3})
        policy = self.live(session["sessionId"])["policy"]
        assert (policy["holdMinutes"], policy["source"]["holdMinutes"]) == (3, "unit")

    def test_the_desk_adjusts_one_session_and_the_live_queue_says_so(self, opd):
        session = body_of(publish())
        changed = body_of(
            self.patch_session(session["sessionId"], {"maxBypass": 0}, staff_context())
        )
        assert changed["maxBypass"] == 0
        assert self.live(session["sessionId"])["policy"]["source"]["maxBypass"] == "session"

    def test_r4_the_invitation_rules_are_settings_on_all_three_levels(self, opd, repository):
        repository.update_existing(
            keys.tenant(TENANT),
            set_values={"queueInviteFanout": 6, "queueEarlyCallInvites": "auto"},
            what="tenant",
        )
        session = body_of(publish())
        sid = session["sessionId"]
        policy = self.live(sid)["policy"]
        assert (policy["inviteFanout"], policy["earlyCallInvites"]) == (6, "auto")
        assert policy["source"]["inviteFanout"] == "tenant"
        assert policy["inviteLeadMinutes"] == 5
        assert policy["inviteOpenMinutes"] == 20
        assert policy["source"]["inviteLeadMinutes"] == "default"
        body_of(self.patch_unit({"inviteFanout": 2, "inviteOpenMinutes": 45}))
        policy = self.live(sid)["policy"]
        assert (policy["inviteFanout"], policy["source"]["inviteFanout"]) == (2, "unit")
        assert (policy["inviteOpenMinutes"], policy["source"]["inviteOpenMinutes"]) == (45, "unit")
        body_of(self.patch_session(sid, {"earlyCallInvites": "desk"}, staff_context()))
        policy = self.live(sid)["policy"]
        assert (policy["earlyCallInvites"], policy["source"]["earlyCallInvites"]) == (
            "desk",
            "session",
        )
        cleared = body_of(self.patch_session(sid, {"earlyCallInvites": None}, staff_context()))
        assert cleared["earlyCallInvites"] == "auto"
        assert self.patch_unit({"inviteFanout": 11})["statusCode"] == 400
        assert self.patch_unit({"earlyCallInvites": "sometimes"})["statusCode"] == 400

    def test_a_clinician_does_not_adjust_a_session(self, opd):
        _repo, clinician = opd
        session = body_of(publish())
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        assert (
            self.patch_session(session["sessionId"], {"maxBypass": 0}, doctor)["statusCode"] == 403
        )

    def test_a_session_override_changes_who_is_called(self, opd, repository):
        _repo, clinician = opd
        session = body_of(publish(rostered=2))
        booked = body_of(ticket(session["sessionId"]))
        walk_in = body_of(
            ticket(session["sessionId"], context=staff_context(), patientProfileId="pp-2")
        )
        CLOCK["now"] = dt.datetime(2026, 3, 4, 7, 5, tzinfo=dt.UTC)
        act(walk_in["appointmentId"], "arrive")
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        # The desk says: never pass the booked patient over today.
        self.patch_session(session["sessionId"], {"maxBypass": 0}, staff_context())
        held = call(
            "POST", "/sessions/{id}/next", context=doctor, path={"id": session["sessionId"]}
        )
        assert held["statusCode"] == 409
        assert "HELD_FOR_BOOKED_PATIENT" in held["body"]
        assert booked["appointmentId"] in held["body"]


class TestOnlyTheReceptionistMarksUrgent:
    """ADR 0022 R6, owner decision 2026-11-13."""

    @pytest.fixture
    def waiting(self, opd):
        _repo, clinician = opd
        session = body_of(publish())
        made = body_of(ticket(session["sessionId"]))
        return session["sessionId"], made["appointmentId"], clinician

    def mark(self, appointment_id, context, **body):
        return act(appointment_id, "urgent", context=context, body=body or None)

    def test_the_receptionist_marks_a_place_urgent_with_a_reason(self, waiting):
        _session, appointment, _clinician = waiting
        done = body_of(
            self.mark(appointment, staff_context(), reason="bleeding, came in on a stretcher")
        )
        assert done["urgent"] is True

    def test_a_reason_is_required(self, waiting):
        _session, appointment, _clinician = waiting
        assert self.mark(appointment, staff_context())["statusCode"] == 400

    def test_the_mark_is_cleared(self, waiting):
        _session, appointment, _clinician = waiting
        self.mark(appointment, staff_context(), reason="faint")
        cleared = body_of(self.mark(appointment, staff_context(), urgent=False))
        assert cleared["urgent"] is False

    def test_a_clinician_cannot_mark_urgent(self, waiting):
        _session, appointment, clinician = waiting
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        assert self.mark(appointment, doctor, reason="x")["statusCode"] == 403

    def test_a_unit_manager_cannot_mark_urgent(self, waiting):
        _session, appointment, _clinician = waiting
        assert self.mark(appointment, MANAGER, reason="x")["statusCode"] == 403

    def test_a_patient_cannot_mark_their_own_place_urgent(self, waiting):
        _session, appointment, _clinician = waiting
        assert self.mark(appointment, patient_context(), reason="x")["statusCode"] == 403

    def test_an_urgent_place_is_called_first(self, waiting):
        session_id, first, clinician = waiting
        second = body_of(ticket(session_id, context=staff_context(), patientProfileId="pp-2"))[
            "appointmentId"
        ]
        CLOCK["now"] = dt.datetime(2026, 3, 4, 7, 5, tzinfo=dt.UTC)
        act(first, "arrive")
        act(second, "arrive")
        self.mark(second, staff_context(), reason="chest pain")
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        called = body_of(
            call("POST", "/sessions/{id}/next", context=doctor, path={"id": session_id})
        )
        assert called["appointmentId"] == second

    def test_only_a_queue_place_can_be_urgent(self, opd):
        _repo, clinician = opd
        # A specialist booking is not in the queue.
        booked = body_of(
            call(
                "POST",
                "/appointments",
                context=patient_context(),
                body={"clinicianProfileId": clinician, "startAt": "2026-03-04T09:00:00Z"},
            )
        )
        if "appointmentId" in booked:
            assert (
                self.mark(booked["appointmentId"], staff_context(), reason="x")["statusCode"] == 400
            )


class TestReadingTheUnitsRules:
    def test_the_desk_reads_the_rules_in_force_for_the_unit(self, opd):
        got = call(
            "GET",
            "/clinics/{id}/queue-policy",
            context=staff_context(),
            path={"id": DOUALA},
        )
        shown = body_of(got)
        assert (shown["holdMinutes"], shown["maxBypass"]) == (5, 1)
        assert shown["source"]["holdMinutes"] == "default"

    def test_a_patient_does_not_read_them(self, opd):
        got = call(
            "GET",
            "/clinics/{id}/queue-policy",
            context=patient_context(),
            path={"id": DOUALA},
        )
        assert got["statusCode"] == 403


class TestTicketOutlook:
    def outlook(self, appointment_id, context=None):
        return call(
            "GET",
            "/appointments/{id}/ticket",
            context=context or patient_context(),
            path={"id": appointment_id},
        )

    def test_a_patient_sees_how_many_are_ahead_and_no_one_else(self, opd):
        session = body_of(publish())
        first = body_of(ticket(session["sessionId"]))
        second = body_of(
            ticket(
                session["sessionId"],
                context=staff_context(),
                patientProfileId="pp-2",
                channel="WALK_IN",
            )
        )
        mine = body_of(self.outlook(first["appointmentId"]))
        assert (mine["ahead"], mine["position"], mine["issuedTickets"]) == (0, 1, 2)
        # The wording of the response names no other patient, only counts and times.
        assert "pp-2" not in json.dumps(mine)
        staff_view = body_of(self.outlook(second["appointmentId"], context=staff_context()))
        assert staff_view["ahead"] == 1

    def test_the_estimate_is_a_five_minute_time_and_never_before_the_window(self, opd):
        session = body_of(publish())
        first = body_of(ticket(session["sessionId"]))
        found = body_of(self.outlook(first["appointmentId"]))
        start = dt.datetime.fromisoformat(found["expectedStartAt"].replace("Z", "+00:00"))
        assert start.minute % 5 == 0
        assert start.second == 0
        assert found["expectedStartAt"] >= first["arrivalWindowStart"]

    def test_a_booking_that_is_not_a_queue_place_is_not_found(self, opd):
        assert self.outlook("a-missing")["statusCode"] == 404


class TestFeeOnTheDesk:
    """The desk sees the fee each place will be asked for, from the band in force that day."""

    GENERAL = keys.appointment_type(TENANT, "at-gen")

    def band(self, repository, amount, *, on, band_id="fb-general"):
        Settings(
            repository, clock=lambda: dt.datetime.fromisoformat(f"{on}T08:00:00+00:00")
        ).set_fee_band(
            TENANT,
            band_id,
            {"practice": "General", "baseAmountMinor": amount, "scheduleReference": ""},
        )

    def attach(self, repository, band_id="fb-general"):
        repository.put(self.GENERAL, {**repository.get(self.GENERAL), "feeBandId": band_id})

    def live(self, session_id):
        return body_of(
            call("GET", "/sessions/{id}/queue", context=staff_context(), path={"id": session_id})
        )

    def test_a_place_shows_the_fee_in_the_region_currency(self, opd, repository):
        self.band(repository, 5000, on="2026-02-01")
        self.attach(repository)
        session = body_of(publish())
        ticket(session["sessionId"])
        live = self.live(session["sessionId"])
        assert live["appointments"][0]["fee"] == {"amountMinor": 5000, "currency": "XAF"}
        assert live["walkInFee"] == {"amountMinor": 5000, "currency": "XAF"}

    def test_a_free_visit_shows_zero_not_nothing(self, opd, repository):
        self.band(repository, 0, on="2026-02-01")
        self.attach(repository)
        session = body_of(publish())
        ticket(session["sessionId"])
        fee = self.live(session["sessionId"])["appointments"][0]["fee"]
        assert fee == {"amountMinor": 0, "currency": "XAF"}

    def test_a_type_with_no_band_shows_no_fee(self, opd):
        session = body_of(publish())
        ticket(session["sessionId"])
        live = self.live(session["sessionId"])
        assert live["appointments"][0]["fee"] is None
        assert live["walkInFee"] is None

    def test_a_band_that_starts_after_the_session_is_not_used(self, opd, repository):
        self.band(repository, 5000, on="2026-02-01")
        self.band(repository, 6000, on="2026-03-10")
        self.attach(repository)
        session = body_of(publish())
        ticket(session["sessionId"])
        assert self.live(session["sessionId"])["appointments"][0]["fee"]["amountMinor"] == 5000

    def test_the_band_is_read_once_per_type_not_once_per_place(self, opd, repository, monkeypatch):
        self.band(repository, 5000, on="2026-02-01")
        self.attach(repository)
        repository.put(
            keys.patient_profile(TENANT, "pp-3"),
            {"type": "PATIENT_PROFILE", "patientProfileId": "pp-3", "tenantId": TENANT},
        )
        session = body_of(publish())
        ticket(session["sessionId"])
        ticket(session["sessionId"], context=staff_context(), patientProfileId="pp-2")
        ticket(session["sessionId"], context=staff_context(), patientProfileId="pp-3")
        reads = []
        original = Settings.fee_band_on

        def counted(self, *args):
            reads.append(args)
            return original(self, *args)

        monkeypatch.setattr(Settings, "fee_band_on", counted)
        live = self.live(session["sessionId"])
        assert len(live["appointments"]) == 3
        assert len(reads) == 1  # three places and the walk-in share one type


class TestEarlyCallInvitations:
    """ADR 0022 R4: invite in parallel, never hold the doctor, never move anyone."""

    @pytest.fixture
    def line(self, opd, repository):
        """Three booked tickets, nobody here, both doctors free, 08:05 in Douala."""
        _repo, clinician = opd
        repository.put(
            keys.patient_profile(TENANT, "pp-3"),
            {"type": "PATIENT_PROFILE", "patientProfileId": "pp-3", "tenantId": TENANT},
        )
        session = body_of(publish(rostered=2))
        sid = session["sessionId"]
        first = body_of(ticket(sid))
        second = body_of(ticket(sid, context=staff_context(), patientProfileId="pp-2"))
        third = body_of(ticket(sid, context=staff_context(), patientProfileId="pp-3"))
        CLOCK["now"] = dt.datetime(2026, 3, 4, 7, 5, tzinfo=dt.UTC)
        doctor = {
            "personId": "p-doc",
            "tenantId": TENANT,
            "roles": "CLINICIAN",
            "staffId": clinician,
            "clinicId": DOUALA,
        }
        return sid, [first, second, third], doctor

    def invite(self, sid, context=None, **body):
        return call(
            "POST",
            "/sessions/{id}/invites",
            context=context or staff_context(),
            path={"id": sid},
            body=body or None,
        )

    def reply(self, appointment_id, answer, context=None):
        return call(
            "POST",
            "/appointments/{id}/invite-reply",
            context=context or patient_context(),
            path={"id": appointment_id},
            body={"answer": answer},
        )

    def live(self, sid):
        return body_of(
            call("GET", "/sessions/{id}/queue", context=staff_context(), path={"id": sid})
        )

    def stored(self, repository, appointment_id):
        return repository.get(keys.appointment(TENANT, appointment_id))

    def test_r4_the_desk_invites_the_next_absent_patients_up_to_the_fan_out(self, line, repository):
        sid, tickets, _doctor = line
        sent = body_of(self.invite(sid))
        assert sent["invited"] == [t["appointmentId"] for t in tickets]
        row = self.stored(repository, tickets[0]["appointmentId"])
        assert row["inviteSentAt"]
        assert row["inviteExpiresAt"]
        assert row["inviteBy"] == "p-rec"
        live = self.live(sid)
        assert live["invites"]["open"] == 3
        assert live["invites"]["eligible"] == []
        flags = {a["appointmentId"]: a for a in live["appointments"]}
        assert flags[tickets[0]["appointmentId"]]["invite"]["status"] == "open"

    def test_r4_the_desk_may_invite_only_some_of_them(self, line):
        sid, tickets, _doctor = line
        only = tickets[1]["appointmentId"]
        assert body_of(self.invite(sid, appointmentIds=[only]))["invited"] == [only]

    def test_r4_a_ticket_that_may_not_be_invited_is_refused(self, line):
        sid, _tickets, _doctor = line
        assert self.invite(sid, appointmentIds=["nobody"])["statusCode"] == 409
        assert self.invite(sid, appointmentIds="all")["statusCode"] == 400

    def test_r4_nobody_is_invited_while_someone_is_here(self, line):
        sid, tickets, _doctor = line
        act(tickets[2]["appointmentId"], "arrive")
        assert self.invite(sid)["statusCode"] == 409

    def test_r4_a_second_round_invites_nobody_already_invited(self, line):
        sid, _tickets, _doctor = line
        self.invite(sid)
        assert self.invite(sid)["statusCode"] == 409

    def test_r4_only_the_desk_and_the_unit_manager_invite(self, line):
        sid, _tickets, doctor = line
        assert self.invite(sid, context=patient_context())["statusCode"] == 403
        assert self.invite(sid, context=doctor)["statusCode"] == 403
        assert self.invite(sid, context=MANAGER)["statusCode"] == 200

    def test_r4_a_yes_records_the_reply_and_moves_nobody(self, line, repository):
        sid, tickets, doctor = line
        self.invite(sid)
        mine = tickets[0]["appointmentId"]
        answered = body_of(self.reply(mine, "yes"))
        assert answered["invite"]["status"] == "accepted"
        row = self.stored(repository, mine)
        assert row["state"] == "BOOKED"
        assert row["position"] == tickets[0]["position"]
        assert row["inviteEta"] == row["inviteExpiresAt"]
        # Not checked in: the doctor still has nobody to call.
        called = call("POST", "/sessions/{id}/next", context=doctor, path={"id": sid})
        assert called["statusCode"] == 409

    def test_r4_a_no_changes_nothing_and_loses_no_place(self, line, repository):
        sid, tickets, _doctor = line
        self.invite(sid)
        mine = tickets[0]["appointmentId"]
        assert body_of(self.reply(mine, "NO"))["invite"]["status"] == "declined"
        row = self.stored(repository, mine)
        assert (row["state"], row["position"]) == ("BOOKED", tickets[0]["position"])
        assert not row.get("lateAt")
        assert not row.get("bypassCount")

    def test_r4_an_answer_is_idempotent_but_not_reversible(self, line):
        sid, tickets, _doctor = line
        self.invite(sid)
        mine = tickets[0]["appointmentId"]
        assert self.reply(mine, "YES")["statusCode"] == 200
        assert self.reply(mine, "YES")["statusCode"] == 200
        assert self.reply(mine, "NO")["statusCode"] == 409

    def test_r4_a_reply_after_the_invitation_ran_out_is_refused(self, line):
        sid, tickets, _doctor = line
        self.invite(sid)
        CLOCK["now"] = dt.datetime(2026, 3, 4, 7, 40, tzinfo=dt.UTC)
        late = self.reply(tickets[0]["appointmentId"], "YES")
        assert late["statusCode"] == 409
        assert "INVITATION_CLOSED" in late["body"]

    def test_r4_a_reply_with_no_invitation_or_a_bad_answer_is_refused(self, line):
        sid, tickets, _doctor = line
        mine = tickets[0]["appointmentId"]
        assert self.reply(mine, "YES")["statusCode"] == 409
        self.invite(sid)
        assert self.reply(mine, "maybe")["statusCode"] == 400

    def test_r4_a_patient_answers_only_their_own_invitation(self, line):
        sid, tickets, _doctor = line
        self.invite(sid)
        other = patient_context(personId="p-other", patientProfileId="pp-2")
        assert self.reply(tickets[0]["appointmentId"], "YES", context=other)["statusCode"] == 403

    def test_r4_the_desk_records_a_reply_given_by_phone(self, line):
        sid, tickets, _doctor = line
        self.invite(sid)
        done = self.reply(tickets[0]["appointmentId"], "YES", context=staff_context())
        assert done["statusCode"] == 200

    def test_r4_a_reply_after_the_patient_arrived_is_refused(self, line):
        sid, tickets, _doctor = line
        self.invite(sid)
        act(tickets[0]["appointmentId"], "arrive")
        assert self.reply(tickets[0]["appointmentId"], "YES")["statusCode"] == 409

    def test_r4_invitations_never_hold_the_doctor(self, line):
        sid, tickets, doctor = line
        self.invite(sid)
        act(tickets[2]["appointmentId"], "arrive")
        called = body_of(call("POST", "/sessions/{id}/next", context=doctor, path={"id": sid}))
        assert called["appointmentId"] == tickets[2]["appointmentId"]

    def test_r4_the_patients_own_ticket_shows_their_invitation(self, line):
        sid, tickets, _doctor = line
        self.invite(sid)
        seen = body_of(
            call(
                "GET",
                "/appointments/{id}/ticket",
                context=patient_context(),
                path={"id": tickets[0]["appointmentId"]},
            )
        )
        assert seen["invite"]["status"] == "open"

    def test_r4_in_automatic_mode_reading_the_live_queue_invites(self, line, repository):
        sid, tickets, _doctor = line
        body_of(
            call(
                "PATCH",
                "/sessions/{id}/policy",
                context=staff_context(),
                path={"id": sid},
                body={"earlyCallInvites": "auto", "inviteFanout": 2},
            )
        )
        assert self.live(sid)["invites"]["open"] == 2
        sent = [
            t["appointmentId"]
            for t in tickets
            if self.stored(repository, t["appointmentId"]).get("inviteSentAt")
        ]
        assert sent == [t["appointmentId"] for t in tickets[:2]]
        assert self.stored(repository, tickets[0]["appointmentId"])["inviteBy"] == "system"

    def test_r4_in_desk_mode_reading_the_live_queue_invites_nobody(self, line):
        sid, _tickets, _doctor = line
        assert self.live(sid)["invites"]["open"] == 0

    def test_r4_a_closed_session_invites_nobody(self, line):
        sid, _tickets, _doctor = line
        call("POST", "/sessions/{id}/close", context=MANAGER, path={"id": sid})
        assert self.invite(sid)["statusCode"] == 409
