# 0025. Staff book procedures; patients do not request them

Status: accepted (the owner's decision, 2026-12-23); its inbox for old requests is replaced by [ADR 0026](0026-no-procedure-requests.md)
Replaces: the patient's request in [ADR 0005](0005-procedures-are-staff-sized.md) and FR-BKG-14

## Context

A patient could ask for a procedure in a few words. The unit then sized it,
placed it and waited for the patient to confirm. Whether someone needs a
procedure is decided in a consultation, so the request mostly repeated what a
clinician had already said. It also gave Find care a third choice beside seeing
a doctor and booking a specialist.

## Decision

The patient's side offers two ways to get care: the outpatient queue and a
specialist. A procedure is booked by staff, from Book for a patient, with its
length and time. It appears in the patient's visits, where they confirm it.

`POST /procedure-requests`, the `procedure.request` permission and the
`patientRequestable` setting are removed. Patients still receive the procedure
types from `GET /appointment-types`, so a procedure in their visits has a name;
booking one remains refused.

## Consequences

- Requests made before this are kept. The unit's inbox still lists, places and
  declines them, and appears in the console menu only while one is waiting.
- `REQUESTED` and `DECLINED` stay in the lifecycle as history, and no endpoint
  creates a request. Both can go once no record holds them.
- The Flutter app still has its request screen. The server no longer accepts it,
  and the app then shows that no procedure can be requested. The screen goes
  when work on the app resumes.
