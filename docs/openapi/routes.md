# Routes still to come

What the Technical Document (ATR-TD-001, section 9) plans and nobody has built.
Everything the API serves is in `atria.yaml`; a test compares the two
(`infra/tests/test_stacks.py`), so a new route is written there first. Where a
route was built under another path than the document's, `atria.yaml` is right.

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| POST | `/me/phone/code` and `/me/phone/verify` | patient.update (own) | Send and check the one-time code that verifies a mobile |
| POST | `/me/guardian` | patient.update (own) | Link a guardian for a patient under 18 and record the consent method |
| GET and PUT | `/me/preferences` | patient.update (own) | Channels, lead times, proxy recipient |
| GET and POST | `/me/consents` and `/me/export` | patient.read (own) | Read one's consents, take a copy of one's data |
| POST | `/appointments/{id}/referral` | appointment.create | Referring facility and clinician, with an upload for the note |
| PATCH | `/patients/{id}` | patient.update | Change a patient's record at the desk |
| POST | `/appointments/{id}/feedback` | feedback.submit | Structured answers and a safety or conduct flag, after an attended visit |
| GET | `/feedback` | feedback.read | Own, unit or hospital-wide aggregate |
| POST | `/messages/{id}/resend` | message.send | Send a failed message again; the desk phones instead |

Procedure requests are not coming back ([ADR 0026](../adr/0026-no-procedure-requests.md)).
