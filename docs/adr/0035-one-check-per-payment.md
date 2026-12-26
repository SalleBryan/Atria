# 0035. One check per payment, and a list for the rest

Status: accepted (owner decision, 2026-12-26)
Extends: [ADR 0023](0023-visit-fees-by-mobile-money.md)

## Context

Fapshi reports each payment through its webhook, once. If that message is lost,
nothing in Atria learns that the patient paid, unless somebody happens to open the
visit. Money would be taken for a visit that reads as unpaid.

An hourly round of every open payment was proposed first. It runs whether or not
anybody is paying, reads the whole table or needs an index of open payments, and
answers up to an hour late.

## Decision

- **Each payment has its own check.** As it starts, and before the prompt is sent, a
  one-time schedule is created for it in EventBridge Scheduler, as a reminder is.
- **A settled payment costs one read.** The check stops there and never calls Fapshi.
  Nearly every payment ends this way, because the webhook arrives in seconds.
- **An open one is asked about**, and a further check is arranged: after 10 minutes,
  an hour more, then a day more. The waits are a setting of the deployment
  (`payment_check_minutes`).
- **After the last, a person takes over.** The payment goes on a list for the
  receptionists and manager of the visit's unit, and for the administrators
  (`payment.resolve`). One Fapshi has no trace of at all was never asked for, and is
  left alone. A check that could not be scheduled puts its payment on the list at
  once.
- **The list is a sparse index.** A payment carries its key only while it is
  unresolved, so reading the list costs what is on it. Fapshi's answer takes it off
  whenever it comes.
- **Nobody can mark a payment paid.** A person can ask Fapshi again, or close the
  payment with a note. Closing lets the patient be asked again. Only Fapshi's word
  makes a visit paid (ADR 0023).
- **The visit follows the payment that was made.** A prompt a patient left can be
  paid after another was sent. The visit then points at the one that was paid; if
  both were, the second goes on the list to be given back.

## Consequences

- Nothing runs when nobody is paying. A payment costs one schedule and one short
  function run, well inside the free allowance of both at the volumes expected.
- The list has no place in the menu, where it would nearly always be empty. The
  page a day starts on points to it while there is something on it.
- Every reading, check and closing of the list is on the audit log.
- Atria does not return money. Giving a second payment back is done by the hospital,
  through Fapshi or in cash, and noted.
