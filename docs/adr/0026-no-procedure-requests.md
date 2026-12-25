# 0026. Procedure requests are gone for every role

Status: accepted (the owner's decision, 2026-12-25)
Replaces: the consequences of [ADR 0025](0025-staff-book-procedures.md) that kept the inbox, and FR-STF-15

## Context

ADR 0025 stopped patients asking for a procedure, but kept a staff page to
answer what had been asked before. The page could only empty, few units would
ever see it, and it kept routes, a permission and a message alive for it. The
owner judged the option impractical and dropped it.

## Decision

No role can ask for, list, place or decline a procedure request. Removed:

- `GET /clinics/{id}/requests`, `POST /appointments/{id}/place` and `/decline`;
- the `procedure.size_and_place` permission and the `BOOKING_DECLINED` message;
- the console's Requests page, and the phone app's request screens.

Staff still book a procedure from Book for a patient, under
`appointment.create`, and the patient confirms the time. That is unchanged.

## Consequences

- No record is altered. A request that was never answered is read as closed: it
  is among the patient's past visits, says no time was set, and leads to seeing
  a doctor. Seven were waiting on the development system on this date.
- `REQUESTED` and `DECLINED` stay in the lifecycle as retired states, with no way
  in or out. They can go once no record holds them.
- The audit log and the message log keep the words for what was recorded before.
- A procedure is booked for its type's usual length. Setting the length of one
  procedure (audit F06) is still open.
