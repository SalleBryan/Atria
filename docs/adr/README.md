# Architecture decision records

Records 0001 to 0015 carry the decisions made in the Technical Document (ATR-TD-001,
section 3). Later records are decisions taken during development.
They are the reasons the code is shaped the way it is. A change that contradicts one of
these updates the record in the same pull request.

| ADR | Decision | Source |
| --- | --- | --- |
| [0001](0001-three-service-lines.md) | Three service lines | AD-01 |
| [0002](0002-book-a-place-in-a-session.md) | Book a place in a session | AD-02 |
| [0003](0003-disruption-offers-it-does-not-impose.md) | Disruption offers, it does not impose | AD-03 |
| [0004](0004-grid-unit-plus-typed-duration.md) | Grid unit plus typed duration | AD-04 |
| [0005](0005-procedures-are-staff-sized.md) | Procedures are staff-sized | AD-05 |
| [0006](0006-intake-per-appointment-type.md) | Intake per appointment type | AD-06 |
| [0007](0007-fee-ledger-without-moving-money.md) | Fee ledger without moving money | AD-07 |
| [0008](0008-four-range-views-and-a-history-horizon.md) | Four range views and a history horizon | AD-08 |
| [0009](0009-date-of-birth-and-a-verified-phone.md) | Date of birth and a verified phone | AD-09 |
| [0010](0010-one-person-separate-profiles-fair-queues.md) | One person, separate profiles, fair queues | AD-10 |
| [0011](0011-ratings-stay-off-prices-and-off-names.md) | Ratings stay off prices and off names | AD-11 |
| [0012](0012-channel-and-type-are-two-axes.md) | Channel and type are two axes | AD-12 |
| [0013](0013-region-pack.md) | Region pack | AD-13 |
| [0014](0014-queues-dead-letters-alarms-and-a-budget.md) | Queues, dead letters, alarms and a budget | AD-14 |
| [0015](0015-roles-are-fixed-at-account-creation.md) | Roles are fixed at account creation | AD-15 |
| [0016](0016-python-on-aws-typescript-in-the-browser.md) | Python on AWS, TypeScript in the browser | project |
| [0017](0017-the-person-item-summarises-its-memberships.md) | The person item summarises its memberships | project |
| [0018](0018-where-the-password-rules-live.md) | Where the password rules live | project |
| [0019](0019-motion-is-material-3-expressive-springs.md) | Motion is Material 3 Expressive springs | project |
| [0020](0020-every-email-shares-the-platform-look.md) | Every email shares the platform's look | project |
| [0021](0021-the-app-talks-to-cognito-directly.md) | The app talks to Cognito directly | project |
| [0022](0022-the-doctor-never-idles-and-a-promise-is-never-skipped.md) | The doctor never idles, and a promise is never skipped (accepted) | project |
| [0023](0023-visit-fees-by-mobile-money.md) | Visit fees by mobile money (accepted) | project |
| [0024](0024-texts-cost-what-they-must.md) | Texts cost what they must, and no more (proposed) | project |
| [0025](0025-staff-book-procedures.md) | Staff book procedures; patients do not request them (accepted) | project |
| [0026](0026-no-procedure-requests.md) | Procedure requests are gone for every role (accepted) | project |
| [0027](0027-what-a-visit-owes-after-a-change.md) | What a visit owes its patient after a change (accepted) | project |
| [0028](0028-a-queue-that-matches-the-room.md) | A queue that matches the room (accepted) | project |
| [0029](0029-how-a-staff-account-ends.md) | How a staff account ends, and what the audit log keeps (accepted) | project |
| [0030](0030-commercial-scope-moves-into-phase-3.md) | Commercial scope moves into Phase 3 (proposed) | project, business lane |
| [0031](0031-usage-metering-reads-the-message-log.md) | Usage metering reads the message log | project, business lane |
| [0032](0032-the-unit-manager-sets-hours-and-leave.md) | The unit manager sets hours and leave (accepted) | project |
| [0033](0033-the-desk-puts-its-own-records-right.md) | The desk puts its own records right (accepted) | project |
| [0034](0034-a-visit-keeps-the-price-it-was-booked-at.md) | A visit keeps the price it was booked at (accepted) | project |
| [0035](0035-one-check-per-payment.md) | One check per payment, and a list for the rest (accepted) | project |

## Constraints

The decisions answer to four external constraints, recorded in
[../constraints.md](../constraints.md).
