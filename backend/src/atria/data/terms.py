"""What a visit was booked on: its price, and until when it is free to cancel (ADR 0034).

Both are settings the hospital may change at any time. A visit keeps the ones
that stood when it was booked, through every move, so that what a patient read
before booking is what they are asked for and what a cancellation is judged by.
They are written on the visit with it.

A visit booked before this was kept carries none. The fee bands are dated
(atria.data.settings), so its price is still the one of the day it was booked.
Its cancellation window is the type's as it stands, for no other was kept.

A price carries no rating or score, and nothing here moves money (AD-07).
"""

from __future__ import annotations

from typing import Any

from atria.data import keys
from atria.data.repository import Item, Repository
from atria.data.settings import Settings

Fee = dict[str, Any]


class VisitTerms:
    """The terms of one tenant's visits. Each setting is read once, however many visits ask."""

    def __init__(self, repository: Repository, tenant_id: str) -> None:
        self._repo = repository
        self._tenant_id = tenant_id
        self._kinds: dict[str, Item] = {}
        self._stood: dict[tuple[str, str], Item] = {}
        self._currency: str | None = None

    def on(self, type_id: object, day: str) -> Item:
        """The terms a visit of this type is booked on, on a day (UTC, as the bands are dated)."""
        key = (str(type_id or ""), day)
        if key not in self._stood:
            self._stood[key] = self._read(*key)
        return self._stood[key]

    def of(self, appointment: dict[str, Any]) -> Item:
        """The terms this visit was booked on."""
        kept = appointment.get("terms")
        if kept:
            return dict(kept)
        booked = str(appointment.get("createdAt") or appointment.get("startAt") or "")
        return self.on(appointment.get("appointmentTypeId"), booked[:10])

    def fee(self, appointment: dict[str, Any]) -> Fee | None:
        """What this visit costs, or None when its type has no fee band."""
        return fee_in(self.of(appointment))

    def window(self, appointment: dict[str, Any]) -> int:
        """How many minutes ahead this visit may still be cancelled for a full refund."""
        return int(self.of(appointment).get("cancellationWindowMinutes") or 0)

    def currency(self) -> str:
        if self._currency is None:
            tenant = self._repo.get(keys.tenant(self._tenant_id)) or {}
            pack = self._repo.get(keys.region_pack(str(tenant.get("regionPackCode") or "CM")))
            self._currency = str((pack or {}).get("currency") or "XAF")
        return self._currency

    def _kind(self, type_id: str) -> Item:
        if type_id not in self._kinds:
            found = self._repo.get(keys.appointment_type(self._tenant_id, type_id))
            self._kinds[type_id] = found or {}
        return self._kinds[type_id]

    def _read(self, type_id: str, day: str) -> Item:
        kind = self._kind(type_id) if type_id else {}
        band_id = kind.get("feeBandId")
        band = (
            Settings(self._repo).fee_band_on(self._tenant_id, str(band_id), day)
            if band_id
            else None
        ) or {}
        amount = band.get("baseAmountMinor")
        terms = {
            "cancellationWindowMinutes": int(kind.get("cancellationWindowMinutes") or 0),
            "feeBandId": band_id,
            "practice": band.get("practice"),
            "bandEffectiveFrom": band.get("effectiveFrom"),
            # Whole francs; a type with no band records none rather than a guess.
            "amountMinor": int(str(amount)) if amount is not None else None,
            "currency": self.currency(),
        }
        return {name: value for name, value in terms.items() if value is not None}


def fee_in(terms: dict[str, Any] | None) -> Fee | None:
    """The price in a visit's terms, as the API gives it."""
    if not terms or terms.get("amountMinor") is None:
        return None
    return {"amountMinor": int(terms["amountMinor"]), "currency": str(terms["currency"])}
