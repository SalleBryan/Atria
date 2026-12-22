# 0024. Texts cost what they must, and no more

Status: proposed (built, waiting for the owner to choose the gateway)
Revises: the SMS part of [ADR 0014](0014-queues-dead-letters-alarms-and-a-budget.md)

## Context

AWS billed 0.28821 USD for each text to Cameroon in September and October 2026,
about 173 XAF. Cameroonian gateways publish 9 to 13 XAF. Three faults in Atria
made it worse:

- A queue move on the day of a visit sent two texts: the new time, and then the
  booking confirmation again, because rearranging the reminder fell back to a
  confirmation when it was too late for one.
- The daily SMS budget was a number in the configuration that nothing read.
- A queue notice was texted even when the patient had already opened the push.

## Decision

**One text for one piece of news.** The reminder rearranged after a queue move
is marked as told, so no confirmation stands in for it.

**A daily budget per hospital, enforced.** `smsDailyCapXaf` (default 5,000 XAF)
is checked and spent in one conditional write before each text, on the
hospital's own calendar day. A text is counted by its billed segments at the
gateway's price in `core/sms.py`, and given back if the gateway refuses it. Past
the budget a text is logged FAILED with the reason, which lists it for the desk
to phone. A reminder still goes by email. Sign-in codes are sent by Cognito and
are not counted.

**The gateway is chosen per deployment.** `sms_provider` in
`infra/atria_infra/config.py` is `sns` or `smspro`. SMSPRO carries MTN and
Orange; any other number still goes by SNS. It sends under the hospital's
`smsSenderId`. A refusal of the message or number is final. No credit, a bad key
or an outage is retried and then parked on the dead letter queue, which alarms.
Its delivery reports arrive signed at `POST /webhooks/smspro`.

**A queue notice is pushed first.** Where a push was taken, the text waits
`smsAfterPushMinutes` (default 3, 0 texts at once). It is dropped if the patient
opens their ticket after the push, or if the queue moves again. Patients with a
guardian, invitations about to close, and any fault on the way are texted at
once. Reminders and confirmations are always texted.

## Consequences

- Development stays on SNS until the owner opens an SMSPRO account and stores
  its secret ([runbook](../runbooks/smspro.md)).
- The default budget is about 28 texts a day by SNS and about 384 by SMSPRO.
  A busy hospital must raise it.
- A patient with notifications on who does not look at them hears about a queue
  move three to four minutes later than before.
- A network failure after SMSPRO accepted a text can send it twice. SMSPRO has no
  idempotency key, and a missed notice is worse than a repeated one.
- SMSPRO reports no price, so the spend on the delivery page covers SNS only.
- eTech Keys, which also reaches Camtel and Nexttel, is left out: its public page
  does not say what its API answers.
- Texts name the unit, such as an HIV unit, and now pass through another company.
  A data agreement and neutral unit names are needed before real patients.
