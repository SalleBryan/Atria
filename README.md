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
| `spec/` | The specification as data: roles and permissions, the entity model, the table design, the lifecycles. The single source for both the code and the documents. |
| `backend/` | Lambda services in Python, with the domain rules, the data access layer and the shared HTTP layer. |
| `infra/` | AWS CDK application in Python. |
| `web/` | React web client for all roles. TypeScript. |
| `app/` | Flutter application for patients and staff. |
| `docs/` | Architecture decision records, the API contract, the constraints. |

Everything that runs on AWS is Python and imports `spec/` directly. The web
client cannot, so it holds a generated copy that CI checks is current
(ADR 0016).

## Environments

One development environment in `us-east-1`. The target AWS account is configured
in the infrastructure environment. Development
runs on synthetic data only: no real patient data reaches any environment in
this repository (constraint C-03). Staff import workbooks and credential exports
are local operational files and must never be committed, even when used during
development. Use `tools/seed_dev.py` for the synthetic development dataset.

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

The development data, once the stacks are deployed:

```bash
python tools/seed_dev.py          # the invented hospital, its units, visit types and staff
```

## Deploying

A merge to `main` that passes CI is deployed by the Deploy workflow: the stacks
first, then the web client. By hand, from a checkout with AWS credentials:

```bash
cd infra && npx aws-cdk@2 deploy --all
cd .. && python tools/web_env.py && python tools/deploy_web.py
```

What to do when something goes wrong is in `docs/runbooks/`: failed messages
(`redrive.md`), lost or damaged data (`restore.md`), and the two providers.

## Where things are decided

| Question | Answer lives in |
| --- | --- |
| Who may do what | `spec/atria_spec/roles.py`, applied by `backend/src/atria/core/permissions.py` |
| What states a booking can move through | `spec/atria_spec/lifecycle.py`, applied by `backend/src/atria/core/lifecycle.py` |
| How records are keyed | `spec/atria_spec/keys.py`, built by `backend/src/atria/data/keys.py` |
| Why the architecture is shaped this way | `docs/adr/` |
| What the API promises | `docs/openapi/atria.yaml`, which a test holds to the routes served; what is planned is in `docs/openapi/routes.md` |

## Contributing

Work on a short branch from `main`, named `<type>/<subject>`, and merge it by
pull request once every check passes. Commit subjects read
`type(scope): what changed`. Tests name the requirement they verify. Use
synthetic data only. [docs/adr](docs/adr) holds the decisions this code is
built on.
