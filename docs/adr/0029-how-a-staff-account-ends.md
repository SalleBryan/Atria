# 0029. How a staff account ends, and what the audit log keeps

Status: accepted (follows the SRS; found by checking the built workflows against it, 2026-12-25)
Refines: [ADR 0017](0017-the-person-item-summarises-its-memberships.md) where it speaks of staff

## Context

Staff accounts and the audit log were read against FR-ACC-03 to 18, FR-ADM-01 to
09 and FR-PRV-06. An administrator could suspend a colleague but never take them
back, could remove the last administrator, could make a receptionist a clinician
with no registration, and was never told that a suspended doctor still had
patients booked. The audit log missed whole kinds of action, among them the
deletion of an account, and did not say what a changed value had been.

## Decision

- **A suspended account comes back as it was.** `POST /admin/staff/{id}/reinstate`
  restores the status it had. A lost phone has a way out too:
  `POST /admin/staff/{id}/authenticator` makes the next sign-in set up a new one.
- **Somebody can always run the hospital.** Nobody suspends, deletes or changes the
  role of their own account (`OWN_ACCOUNT`), and the only administrator who can
  sign in cannot be removed by anyone (`LAST_ADMINISTRATOR`).
- **A suspended colleague is out at once.** Their token may live for up to an hour,
  so the API reads the staff record of every staff caller before anything else
  (`http/access.py`) and passes on only the roles the record still holds. That is
  one small read for each staff request. Somebody who is also a patient goes on as
  a patient. A role change ends every session, so the new role arrives at once too.
- **A staff sign-in lasts a working day** through whichever page it was made: 12
  hours, and 24 for an administrator.
- **A role needs what it needs.** A clinician must have a specialty, a year and an
  Ordre number, an administrator an email, everyone else a unit that exists
  (`ROLE_NEEDS_MORE`). Losing the clinician role takes the person out of the
  directory.
- **Visits are never left without a word.** The administrator sees how many visits
  are booked before suspending or deleting a clinician. The visits stand, and the
  overview lists the clinician until the unit has moved or cancelled them. Marking
  them all as needing a new time by itself is a decision for the owner.
- **A unit in use is not removed** (`UNIT_IN_USE`): not while staff work there, a
  visit type is offered there, or a visit is booked there.
- **The audit log has one table of routes** (`core/audited.py`). Each route of the
  API is in `ROUTES` or in `UNRECORDED` with its reason, and a test holds the
  table against what the API serves, so a new route cannot be missed. Entries for
  roles, statuses, settings and fees keep the value before and after.
- **The weekly list counts what patients lost.** Time off that takes patients'
  times is listed with moves and cancellations, by the visits it took.
- **An erasure that fails is heard.** The purge retries what it left half done,
  blanks the address in the message log, and raises an alarm.

## Consequences

- Changing a staff mobile also changes the sign-in, or is refused.
- A clinician browsing Patients sees those booked with them. Searching by name
  still reaches everybody, because they may book for anyone in the hospital.
- The audit log cannot be written to by any function except by adding an entry. The
  payment and directory functions gained that one right.
- A hospital whose only administrator is locked out needs help from outside the
  product. The steps, with a check of identity, are still to be written.
- "Guardian consent" is gone from Settings until the workflow exists.
