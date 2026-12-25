# 0028. A queue that matches the room

Status: accepted (follows the SRS; found by checking the built workflows against it, 2026-12-25)
Refines: [ADR 0022](0022-the-doctor-never-idles-and-a-promise-is-never-skipped.md), [ADR 0027](0027-what-a-visit-owes-after-a-change.md)

## Context

The queue was read against FR-BKG-09 to 13 and FR-STF-01 to 10 with the desk's
real day in mind. Its order of call was right, but the record drifted away from
the room: a walk-in still had to be marked as arrived, the desk could send a
doctor a second patient by pressing twice, nobody could say that a doctor had
left, a place given back stayed taken, and closing a session left the people
still waiting with a place in a queue that would never move.

## Decision

- **The record follows who is here.** A walk-in on the day is `ARRIVED` when the
  place is given. An arrival is recorded on the visit's own day only
  (`NOT_TODAY`). A place in the queue is called from the queue, never started
  from the visit (`CALLED_FROM_QUEUE`).
- **One doctor, one patient.** A call is refused while that doctor still has a
  patient (`DOCTOR_HAS_PATIENT`) or is marked away (`CLINICIAN_AWAY`). That also
  makes pressing Call again safe when an answer was lost.
- **The desk may say how many doctors are left.** `PATCH /sessions/{id}` takes
  `rosteredClinicianCount`, from 1 to 20, with the permission `session.disrupt`.
  The places and the arrival times follow, and everyone whose time moves past the
  tenant's threshold is told. A place already given is never taken back. With no
  doctor left the session is closed instead.
- **Closing tells everyone.** At no hour is a session closed on people who are
  here (`PATIENTS_HERE`): closed, they could be neither called nor finished. Nor
  does anybody arrive in a closed one (`SESSION_CLOSED`). Everyone still waiting is cancelled by the
  hospital, keeps the full entitlement and is told. Somebody already late did not
  come, and is recorded as any other visit is at the end of the day. Closing again
  finishes a closing that was interrupted.
- **A visit is opened and closed by its own clinician**, or by the unit's manager
  (`ANOTHER_CLINICIANS_VISIT`). A specialist takes a patient in under the same two
  conditions as the queue: here, and with nobody else.
- **The pace is learnt from hours really worked.** Each change of the number of
  doctors is kept with its time (`doctorChanges`), and a session that ran over is
  measured to its last patient. Two doctors of whom one left at ten no longer read
  as two slow ones, which made the next sessions too small.
- **Patients already here are named when their doctor goes.** They are not sent a
  message; the desk is told how many wait and speaks to them.
- **A walk-in joins today's queue.** For a later day it is a phone call.
- **An arrival window that has opened does not move.** Moved, its patient could
  never be late. Someone already late is nobody's turn, so others are not told to
  expect them first.
- **A hold starts when a free doctor is waiting**, also when it is the desk's page
  that notices. Until then the page says that the next free doctor will wait. It
  shows the number to ring, because the desk has only minutes.
- **A place given back can be taken.** Capacity counts the places held, not the
  numbers handed out. Numbers are never used twice.
- **A phone booking has a number to call back**, in the queue as for a visit
  (FR-BKG-07). A patient is not offered a place whose turn falls after closing
  (`TURN_AFTER_CLOSING`); the desk may still add someone it can see.
- **The pace is measured from the third consultation.** Before that the planned
  pace is used, since one short visit would promise everyone too early a time.
- **An invited patient may answer the desk.** The desk records "coming" or "not
  earlier" for them. Neither moves anyone (ADR 0022 R4).

## Consequences

- The patient's ticket says how late they may come, in the unit's own minutes.
- The desk's day states its four numbers (FR-STF-02): booked, arrived, waiting,
  did not come.
- Not settled, and with the owner: undoing a wrong arrival, someone who leaves
  unseen, the order of several urgent patients, and walk-ins without a phone.
