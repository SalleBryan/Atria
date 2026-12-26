# 0033. The desk puts its own records right

Status: accepted (owner decisions, 2026-12-26)
Extends: the appointment lifecycle (UML-07a) and the queue ticket lifecycle (UML-07c)

## Context

An arrival and a missed visit had no way back. Marking the wrong person arrived
called the wrong person. A missed visit recorded by mistake refused the refund and
could count against the patient when they booked again (FR-TEN-04).

"Arrived" had one way out, into a consultation. A patient who waited and went home
stayed "arrived" for good: no fee entry (FR-MSR-05), always counted as here, and
their session could not be closed. The only way round was to start and complete a
consultation that never happened.

## Decision

- **A wrong arrival or missed visit is taken back**, on the day of the visit, with a
  reason, by whoever may record it (`appointment.check_in`,
  `appointment.mark_no_show`). The visit returns to the state it had before, read
  from its own history. A missed visit's fee entry goes in the same transaction, and
  it no longer counts as missed. Both the record and the undoing stay in the history,
  and the reason is in the audit log.
- **A consultation that started is not undone.** Nor is a missed place in a session
  that has closed: there is no line left to put it back in.
- **A patient who was here and left unseen** is recorded as called off by the
  patient: `PATIENT_CANCELLED` with the outcome `LEFT_UNSEEN` and a full refund. They
  came; it was the wait that sent them away. No new state is needed, and the reason
  is written by the system, since the action says it.
- **Who says they left.** While they wait, whoever may check them in. Once they are
  called, only the clinician who called them, or the unit manager, knows they did not
  come in. There is no day limit: a visit left open for days has to be closed
  truthfully too.
- **The patient is not told about a wrong tap.** Nothing was sent when it was
  recorded, so nothing is sent when it is taken back. A visit closed as left unseen
  sends the ordinary cancellation notice.

## Consequences

- `NO_SHOW` is no longer an end state in the lifecycle, though nothing but an undo on
  the same day leaves it. The hourly closing (`services/booking/closing.py`) records
  its no-shows after midnight, so those stand.
- The hourly closing still leaves an arrived visit alone. Whether a patient was seen
  is for a person to say, and now they can.
- Reports count a visit left unseen with the cancelled ones. The outcome is kept
  apart in the fee ledger, so how many leave unseen can be shown later.
- Recording that a patient left cannot itself be undone, so the pop-up says so first.
