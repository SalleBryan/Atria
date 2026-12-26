# Restoring the data

NFR-REL-02: at most five minutes of records lost, and the hospital working again
within four hours. Both tables keep every change of the last 35 days
(point in time recovery): `atria-<env>-main` and `atria-<env>-care-context`.

**Not tried yet.** These steps were written from the infrastructure code on
2026-12-26. Until they have been done once on development, with the time each
took written at the end, treat the four hours as a hope.

DynamoDB never restores into a table that exists. It makes a new one, and the
code names its tables, so what comes next depends on what happened.

## First, whatever happened

1. Write down the time of the last moment the records were right, in UTC.
2. Tell the front desks. They work from paper until step 5 of the case below.
3. **Stop the requests:** API Gateway, the API's stage, throttling, rate and
   burst 0. People then see that Atria cannot be reached, and nothing new is
   written over what you are about to repair.
4. **Stop the notices:** disable the `outboxdispatcher` function's trigger on
   the main table's stream, and the hourly closing and daily erasure rules in
   EventBridge. A record copied back looks like a change, and without this
   patients are texted about it.

## A. Records are wrong or missing, the table is there

A bad release or a script changed records.

1. Restore beside the live table:

       aws dynamodb restore-table-to-point-in-time --source-table-name atria-<env>-main --target-table-name atria-<env>-main-restored --restore-date-time <time>

   The indexes and the key come with it. Wait for `ACTIVE`:

       aws dynamodb describe-table --table-name atria-<env>-main-restored --query Table.TableStatus

2. Find what differs before writing anything: the audit log and the function
   logs say which records were touched, and when.
3. Copy only those back to the live table. Leave everything written since that
   is right, and never copy an audit entry (`type` AUDIT_ENTRY) over another.
4. Look at a few of the records in the staff console.
5. Undo steps 3 and 4 of the first list, then delete the restored table once a
   week has passed.

## B. The table is gone

1. Restore under its own name, which is free now:

       aws dynamodb restore-table-to-point-in-time --source-table-arn <arn> --target-table-name atria-<env>-main --restore-date-time <time>

   A deleted table with recovery on keeps a last backup for 35 days. If the
   point in time is refused, restore that one with `restore-table-from-backup`.
2. Switch on again what a restore leaves off: point in time recovery, the
   stream (`NEW_AND_OLD_IMAGES`), expiry on `expiresAt`, deletion protection and
   the tags.
3. The stream has a new address, so the notices listen to nothing. Import the
   table into its stack (`cdk import`), then deploy: the dispatcher's trigger is
   made again.
4. Run `python tools/smoke_console.py` on development, and open a day in the
   staff console anywhere.
5. Undo steps 3 and 4 of the first list.

Do the same for `atria-<env>-care-context` if it was lost too. Its key,
`alias/atria-<env>-care-context`, is separate: a deleted key makes its answers
unreadable for good.

## What this does not bring back

- **Sign-in accounts.** They live in Cognito, which keeps no copies. Without
  them people keep their records and must register again.
- **Messages already sent**, and the queues.

## Tried

Nothing yet. Write here the date, the environment, how long each step took and
what was wrong in these steps.
