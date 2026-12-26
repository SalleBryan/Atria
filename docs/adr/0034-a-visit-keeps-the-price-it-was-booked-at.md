# 0034. A visit keeps the price it was booked at

Status: accepted (owner decision, 2026-12-26)
Changes: FR-MSR-05, and the amount in [ADR 0023](0023-visit-fees-by-mobile-money.md)

## Context

The fee was read from the band in force on the day of the visit, and the free
cancellation window from the visit type as it stood when somebody cancelled. A
hospital that raised a price therefore raised it for patients who had already
booked at the old one, and a shorter window could turn a cancellation the patient
was told was free into a late one.

## Decision

- **A visit carries the terms it was booked on** (`terms`): the fee band, its
  amount and currency, and how long ahead it may be cancelled for a full refund.
  They are written with the booking, by whatever route it is made.
- **They stay through every move.** Moving a visit is not booking another.
- **Everything about the visit reads them** through one place
  (`atria.data.terms.VisitTerms`): the booking and cancellation pages, the queue,
  reminders, mobile payments and the fee ledger.
- **A visit booked before this** carries none. Bands are dated, so its price is the
  one in force the day it was booked. Its window is the type's as it stands: no
  other was kept.
- **A walk-in** is booked on the day, so it pays that day's price.

## Consequences

- A new price reaches a patient only with their next booking. A hospital that
  changes one collects two prices for as long as visits booked before are to come.
- The reports count the fees really asked for, since they read the ledger.
- Clients prefer the visit's own `cancellationWindowMinutes` to the type's.
