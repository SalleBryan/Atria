"""The fee ledger: one entry per visit, written when it closes (FR-MSR-05 to FR-MSR-07).

An entry holds the fee band and the amount the visit was booked on
(atria.data.terms), the outcome and what it entitles the patient to. It is
written in the same transaction as the closing transition, so a closed visit
always has its entry and a visit never has two. A no-show taken back takes its
entry with it, in one transaction too (ADR 0033).

Nothing settles. settledAt stays null throughout Phase 2 and no payment,
card, wallet or refund exists anywhere (FR-MSR-07): an entitlement is a
record of what the rules say, never money moved or owed.

Outcomes map to entitlement as FR-MSR-06 lists them:

    ATTENDED             NONE
    CANCELLED_IN_WINDOW  FULL
    CANCELLED_LATE       PARTIAL
    LEFT_UNSEEN          FULL   they came, waited, and nobody saw them (ADR 0033)
    NO_SHOW              NONE
    CLINIC_CANCELLED     FULL
    CLINIC_RESCHEDULED   NONE   recorded on the move's event; the visit stays open
"""

from __future__ import annotations

import datetime as dt
from typing import Any
from zoneinfo import ZoneInfo

from atria.data import keys
from atria.data.people import new_id
from atria.data.repository import Item, Repository
from atria.data.terms import VisitTerms

ENTITLEMENT = {
    "ATTENDED": "NONE",
    "CANCELLED_IN_WINDOW": "FULL",
    "CANCELLED_LATE": "PARTIAL",
    "LEFT_UNSEEN": "FULL",
    "NO_SHOW": "NONE",
    "CLINIC_CANCELLED": "FULL",
    "CLINIC_RESCHEDULED": "NONE",
}

# The closing transitions that are not cancellations, and the outcome each records.
CLOSING = {"COMPLETED": "ATTENDED", "NO_SHOW": "NO_SHOW"}


class Ledger:
    def __init__(self, repository: Repository) -> None:
        self._repo = repository

    def entry(self, tenant_id: str, appointment_id: str) -> Item | None:
        return self._repo.get(keys.fee_ledger_entry(tenant_id, appointment_id))

    def entry_for(
        self,
        *,
        tenant_id: str,
        appointment: dict[str, Any],
        outcome: str,
        occurred_at: str,
        zone: ZoneInfo,
    ) -> tuple[keys.Key, Item]:
        """The entry a closing visit writes, to go in its closing transaction."""
        if outcome not in ENTITLEMENT:
            raise ValueError(f"unknown outcome {outcome}")
        terms = VisitTerms(self._repo, tenant_id).of(appointment)
        start = dt.datetime.fromisoformat(str(appointment["startAt"]).replace("Z", "+00:00"))
        day = start.astimezone(zone).date().isoformat()
        appointment_id = str(appointment["appointmentId"])
        item: Item = {
            "type": "FEE_LEDGER_ENTRY",
            "feeLedgerEntryId": new_id("fl"),
            "appointmentId": appointment_id,
            "tenantId": tenant_id,
            "clinicId": appointment.get("clinicId"),
            "patientProfileId": appointment.get("patientProfileId"),
            "appointmentTypeId": appointment.get("appointmentTypeId"),
            **{
                name: terms.get(name)
                for name in (
                    "feeBandId",
                    "practice",
                    "bandEffectiveFrom",
                    "amountMinor",
                    "currency",
                )
            },
            "visitDay": day,
            "outcome": outcome,
            "entitlement": ENTITLEMENT[outcome],
            "closedAt": occurred_at,
            # Nothing settles before Phase 3 (FR-MSR-07).
            "settledAt": None,
        }
        return keys.fee_ledger_entry(tenant_id, appointment_id), {
            k: v for k, v in item.items() if v is not None or k == "settledAt"
        }


def entry_view(entry: dict[str, Any] | None) -> dict[str, Any] | None:
    if not entry:
        return None
    return {
        name: entry.get(name)
        for name in (
            "feeBandId",
            "practice",
            "amountMinor",
            "currency",
            "visitDay",
            "outcome",
            "entitlement",
            "closedAt",
            "settledAt",
        )
    }
