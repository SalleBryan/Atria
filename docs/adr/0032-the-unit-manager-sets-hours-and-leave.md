# 0032. The unit manager sets hours and leave

Status: accepted (owner decision, 2026-12-26)
Replaces: the part of the Rev B permission matrix that gave a clinician
`availability.write` over their own record

## Context

A clinician could change their own working hours, block time and record their own
leave. Leave moves patients: every visit inside it becomes one that needs a new
time. So one person could close days that patients had booked, with nobody who
answers for the unit's cover knowing. The unit manager already publishes the
sessions and answers for the rota, but the two could contradict each other.

Marking a clinician unavailable was a second way to do the same thing. It took any
dates up to the length of a leave, and any clinician could mark a colleague.

## Decision

- **The unit manager sets hours, blocked time and leave** for every clinician of
  their unit. `availability.write` is the manager's alone. Clinicians and the desk
  read them, and the page names the manager to ask.
- **A sudden absence does not wait for the manager.** The new permission
  `absence.report` lets a clinician report themselves away, and the desk anyone in
  the unit. It covers today only (`SAME_DAY_ABSENCE`). Any other day is leave under
  another name and needs `availability.write`. Taking an absence back follows the
  same line. `session.disrupt` keeps what it does for a queue session.
- **A unit with no manager is said out loud.** Its clinicians' hours cannot change
  until it has one, so the page says so and the administrator's overview lists the
  unit. The administrator is not given the power instead: giving somebody the unit
  manager role is already theirs to do, and it leaves one person answerable.
- **Changed hours never hide a booked visit.** The hours are saved, the visits
  stand, and those the new hours no longer cover are listed with a link to each
  until someone moves or cancels them. They are worked out each time the page is
  read, so a change of the unit's opening hours shows them too. The list carries no
  patient's name: opening the visit is what reads patient data.

## Consequences

- Hours and leave that clinicians recorded before this stand; only the manager
  changes them from now on.
- A clinician who learns in the evening that they cannot work tomorrow tells the
  manager, or reports it in the morning.
- A clinician cannot yet ask for leave inside Atria, and is not sent a message when
  the manager changes their week. The page shows when the hours last changed.
- A unit may have more than one manager, which is how a manager's own absence is
  covered.
