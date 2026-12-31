# Atria

Healthcare appointment booking for Cameroon. Patients book general
consultations, specialist consultations and procedures; clinic staff run the day
from four role consoles.

Rev B. The specifications this code implements are the Software Requirements
Specification (ATR-SRS-001), the Design Specification (ATR-DS-001) and the
Technical Document (ATR-TD-001).

## Repository layout

| Path | What it holds |
| --- | --- |
| `spec/` | The specification as data: roles and permissions, the entity model, the table design, the lifecycles, and the API contract in `spec/openapi/`. The single source for both the code and the documents. |
| `backend/` | Lambda services in Python, with the domain rules, the data access layer and the shared HTTP layer. |
| `infra/` | AWS CDK application in Python. |
| `web/` | React web client for all roles. TypeScript. |
| `app/` | Flutter application for patients and staff. |

Everything that runs on AWS is Python and imports `spec/` directly. The web
client cannot, so it holds a generated copy that CI checks is current
(ADR 0016).

## Environments

| Environment | Region | Data | Deployed |
| --- | --- | --- | --- |
| `dev` | `us-east-1` | Synthetic only | By every merge to `main` that passes CI |
| `staging` | `us-east-1` | Synthetic only | By hand, from a release tag, once approved |
| `production` | `us-east-1` | Real patients only once the authorisations are held | By hand, from a release tag, once approved |

Only `dev` exists today. Staging and production are defined in
`infra/atria_infra/config.py` and do nothing until the owner has set them up.
All three share one AWS account: every name carries its environment's, each is
deployed with its own `cdk bootstrap` roles, and `dev` makes the few things an
account can hold only once. What only the owner knows is read from these
variables and never committed. A missing one stops the synthesis and is named.

| Variable | Holds |
| --- | --- |
| `ATRIA_ALERT_EMAILS` | Who hears of alarms and spending, separated by commas |
| `ATRIA_NOTICE_SENDER` | The address emails are sent from, verified in SES |
| `ATRIA_WEB_DOMAIN` | The site's address without `https://`; staging can do without |

No real patient data reaches any environment today (constraint C-03). Staff
import workbooks and credential exports are local operational files and must
never be committed, even when used during development. Use `tools/seed_dev.py`
for the synthetic development dataset; it writes to `dev` and nowhere else.

## Getting started

Requirements: Python 3.13 or later, Node 24 or later for the CDK command line,
the AWS CLI with credentials, Flutter 3.44 or later for the mobile client.

```bash
python -m venv .venv
.venv/Scripts/activate            # PowerShell: .venv\Scripts\Activate.ps1
pip install -e ./spec -e "./backend[dev]" -r infra/requirements-dev.txt
```

Then, from the repository root:

```bash
ruff check spec backend && ruff format --check spec backend
cd backend && mypy && pytest
```

Infrastructure, from `infra/`:

```bash
pytest && npx aws-cdk@2 synth
```

After changing anything in `spec/`, regenerate the web client's copy:

```bash
python spec/generate.py
```

The web client, from `web/`, with pnpm at the version `package.json` names:

```bash
pnpm install --frozen-lockfile
python ../tools/web_env.py        # writes .env.local from the deployed environment; needs AWS credentials
pnpm dev                          # http://localhost:5173
pnpm typecheck && pnpm test && pnpm build && pnpm size
```

Without AWS credentials, copy the names `tools/web_env.py` writes into
`.env.local` with made-up values and open
`http://localhost:5173/__preview?as=receptionist` (or `clinician`, `manager`,
`admin`, `patient`): the real screens, signed in as an invented person, against
a stand-in API. `pnpm size` fails when the first page downloads more than its
limit.

The whole journeys, booking, queueing and cancelling, from the patient to the
desk and the doctor, run on both clients against the real services on this
computer. Nothing is deployed and every person is invented:

```bash
cd web && pnpm journeys           # in Chrome, at a computer's size and a phone's
python tools/app_journeys.py      # in the app, no phone needed
```

`tools/local_api.py` is that server, and can be run by itself to use either
client by hand. Only Cognito's own sign-in is left out. After a failure, what
was on the screen is in `web/out/journeys` or `app/build/journeys`.

The development data, once the stacks are deployed:

```bash
python tools/seed_dev.py          # the invented hospital, its units, visit types and staff
python tools/new_hospital.py t-cm-practice-1 "Practice Hospital 1"   # another hospital, set up like it, and its join link
```

## Deploying

A merge to `main` that passes CI is deployed by the Deploy workflow: the stacks
first, then the web client. By hand, from a checkout with AWS credentials:

```bash
cd infra && npx aws-cdk@2 deploy --all
cd .. && python tools/web_env.py && python tools/deploy_web.py
```

Staging and production take a release: tag a commit of `main` that passed CI
(`v1.0.0`), then run the Deploy workflow by hand from that tag and choose the
environment. The run refuses anything else, and waits for a reviewer to approve
it. To go back, run it again from the previous tag. That restores the code, not
the records.

## When something goes wrong

**Messages fail.** Every queue keeps what it could not deliver for 14 days, and
an alarm mails the alarms topic when one arrives. Read the function's log and
fix the cause first, then look at what waits and send it again:

```bash
python tools/redrive.py                   # how many wait in each queue
python tools/redrive.py outbox            # what would be sent again; nothing changes
python tools/redrive.py outbox --write
```

A notice for a visit that has moved on is dropped, not sent. The other queues,
and what each one holds, are described at the top of `tools/redrive.py`.

**The API feels slow.** Whether the last seven days met the target (reads under 800 ms,
bookings under 1,500 ms, 95 per cent of the time) is asked of CloudWatch:

```bash
python tools/weekly_latency.py            # PASS, FAIL or TOO LITTLE DATA, then each route
```

**Data is lost or damaged.** Every table keeps every change of the last 35
days: `atria-<env>-main`, `atria-<env>-care-context`, and the payments, whose
name begins `atria-<env>-api-Payment`. DynamoDB restores into a new table, never
into one that exists:

```bash
aws dynamodb restore-table-to-point-in-time --source-table-name atria-<env>-main \
  --target-table-name atria-<env>-main-restored --restore-date-time <time>
```

On development, 2,147 records took five and a half minutes (27 December 2026).

Before copying records back, stop the requests (API stage throttling at 0) and
the notices, since a record written to the live table looks like a change and
patients would be told of it. Disable the scheduled rules and the
`noticesender` trigger, but **delete** the `outboxdispatcher` trigger on the
stream: one that is only disabled goes on from where it stopped, and tells
patients everything the day it is switched on. Make it again afterwards with
starting position `LATEST`.

A restored table comes without point in time recovery, its stream, expiry on
`expiresAt`, deletion protection and tags; switch them on again before it serves.
Its `ItemCount` reads 0 for some hours, which does not mean that it is empty.
Sign-in accounts live in Cognito and are not part of a restore.

**A provider refuses.** The Fapshi credentials are in Secrets Manager as
`atria/<env>/fapshi` (`atria/sandbox/fapshi` in development: `apiuser`, `apikey`,
`webhookSecret`), the SMSPRO ones as `atria/<env>/smspro` (`apiKey`,
`webhookSecret`). Enter them only in the consoles. Each webhook address is an
output of the API stack, `FapshiWebhookUrl` and `SmsproWebhookUrl`. A payment
with no answer appears under Payments, where **Check again** asks Fapshi.

## Where things are decided

| Question | Answer lives in |
| --- | --- |
| Who may do what | `spec/atria_spec/roles.py`, applied by `backend/src/atria/core/permissions.py` |
| What states a booking can move through | `spec/atria_spec/lifecycle.py`, applied by `backend/src/atria/core/lifecycle.py` |
| How records are keyed | `spec/atria_spec/keys.py`, built by `backend/src/atria/data/keys.py` |
| What the API promises | `spec/openapi/atria.yaml`, which a test holds to the routes served |

Comments name the decision they follow as "ADR" and a number, and the
requirement as "FR" or "NFR". The decision records and the three documents are
kept outside this repository.

## Contributing

Work on a short branch from `main`, named `<type>/<subject>`, and merge it by
pull request once every check passes. Commit subjects read
`type(scope): what changed`. Tests name the requirement they verify. Use
synthetic data only.
