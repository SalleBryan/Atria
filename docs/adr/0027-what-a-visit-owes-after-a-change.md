# 0027. What a visit owes its patient after a change

Status: accepted (follows the SRS; found by checking the built workflows against it, 2026-12-25)
Refines: [ADR 0003](0003-disruption-offers-it-does-not-impose.md), [ADR 0024](0024-texts-cost-what-they-must.md), [ADR 0025](0025-staff-book-procedures.md)

## Context

Each workflow for booking, moving and cancelling was read against the SRS.
Several held only for the ordinary case. A visit that had been moved could not
be marked as needing a new time, a patient whose time the hospital took away
could still be recorded as cancelling late, one patient could hold two visits at
the same hour, and a patient with no email address was told of nothing.

## Decision

- **A moved visit is a full visit.** `RESCHEDULED` can be confirmed by its
  patient, and disrupted when its clinician becomes unavailable. A procedure
  moved by staff asks its patient to confirm again.
- **The hospital's change never costs the patient.** Cancelling a visit that
  waits for a new time keeps the full entitlement, whenever it is cancelled.
- **One patient, one place at a time.** A booking or a move onto a time the
  patient already has a visit is refused (`PATIENT_HAS_VISIT`), naming that visit.
- **A move goes inside the clinician's hours** (`CLINICIAN_NOT_WORKING`), as a
  booking does. A visit whose time has started is not cancelled or moved
  (`VISIT_STARTED`); the desk records what happened instead.
- **A refusal names its rule.** The client tells these apart from a time somebody
  else took, and never says "taken" when it was not.
- **Nobody is told by an address they do not have.** A patient with no email is
  texted when staff move the visit, the hospital cancels it, it needs a new
  time, or staff placed a procedure that waits for their yes. A visit whose
  doctor was away and that gets a new time counts as moved. Other notices to that patient are not sent as texts, for the reason in
  ADR 0024. The desk's screens say which it will be, and say so when neither is
  possible.
- **Time marked unavailable by mistake can be given back** by whoever may mark
  it. The dialog counts the visits inside the time before it is taken, and
  the answer names any visit that could not be changed.

## Consequences

- A visit shows staff who may read the patient how to reach them, and who
  referred them. The referral's note is read by the clinician they were sent to.
- Visits already disrupted keep their state when time is given back, because the
  patient may have been told. The desk moves or cancels each one.
- `GET /appointment-types` also returns `reminderLeadHours`, so every screen
  states the hospital's own reminder time.
- How long an offer of a new time stays open is not settled.
