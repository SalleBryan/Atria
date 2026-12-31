"""A second hospital, set up like the first by tools/new_hospital.py (ADR 0049)."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

from atria.data import hospitals, keys
from atria.data.catalogue import Catalogue, appointment_type_listing, clinic_listing

sys.path.insert(0, str(Path(__file__).parents[3] / "tools"))

import new_hospital  # noqa: E402

pytestmark = pytest.mark.usefixtures("table")

FIRST, SECOND = "t-cm-001", "t-cm-practice-1"


@pytest.fixture
def opened(table, repository):
    repository.put(
        keys.tenant(FIRST),
        {
            "tenantId": FIRST,
            "name": "First Hospital",
            "status": "ACTIVE",
            "reminderLeadHours": 48,
            "firstAppointmentAt": "2026-09-23T08:23:51Z",
            "emailSenderName": "First Hospital",
            "patientNumberPrefix": "FH",
            **hospitals.listing(FIRST),
        },
    )
    repository.put(
        keys.clinic(FIRST, "u-rhb-eye"),
        {
            "tenantId": FIRST,
            "clinicId": "u-rhb-eye",
            "name": "Eye Unit",
            "address": "First Hospital, Hill Road",
            "phone": "+237233000001",
            **clinic_listing(FIRST, "u-rhb-eye", "Eye Unit"),
        },
    )
    repository.put(
        keys.appointment_type(FIRST, "at-eye"),
        {
            "tenantId": FIRST,
            "appointmentTypeId": "at-eye",
            "name": "Eye test",
            "clinicIds": ["u-rhb-eye"],
            "feeBandId": "fb-eye",
            **appointment_type_listing(FIRST, "at-eye", "Eye test"),
        },
    )

    def go():
        return new_hospital.copy_set_up(
            repository, table, source=FIRST, target=SECOND, name="Practice Hospital 1"
        )

    return repository, go


def test_the_set_up_is_copied_and_every_record_is_its_own(opened):
    repository, go = opened
    go()
    (unit,) = Catalogue(repository).clinics(SECOND)
    (offered,) = Catalogue(repository).appointment_types(SECOND)
    assert (unit["clinicId"], unit["name"]) == ("u-practice1-eye", "Eye Unit")
    assert repository.get(keys.clinic(SECOND, "u-practice1-eye")) == unit
    assert (offered["clinicIds"], offered["feeBandId"]) == (["u-practice1-eye"], "fb-practice1-eye")
    # The first is as it was.
    assert [u["clinicId"] for u in Catalogue(repository).clinics(FIRST)] == ["u-rhb-eye"]


def test_what_belongs_to_the_first_alone_stays_there(opened):
    repository, go = opened
    go()
    second = repository.get(keys.tenant(SECOND))
    assert (second["name"], second["reminderLeadHours"]) == ("Practice Hospital 1", 48)
    assert "firstAppointmentAt" not in second
    assert "patientNumberPrefix" not in second
    assert second["emailSenderName"] == "Atria"
    # Nobody who practises is sent to the first, or rings it.
    (unit,) = Catalogue(repository).clinics(SECOND)
    assert unit["address"] == "Practice Hospital 1"
    assert unit["phone"] == ""


def test_its_code_joins_it_and_a_second_run_changes_nothing(opened):
    repository, go = opened
    code = go()
    before = repository.get(keys.tenant(SECOND))
    assert hospitals.Hospitals(repository).joined_with(code)["tenantId"] == SECOND
    assert go() == code
    assert repository.get(keys.tenant(SECOND)) == before
    assert [h["tenantId"] for h in hospitals.Hospitals(repository).all()] == [FIRST, SECOND]
