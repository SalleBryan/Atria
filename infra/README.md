# infra

The AWS CDK application, in Python.

## Stacks

| Stack | Holds |
| --- | --- |
| `atria-dev-data` | The main table with its seven indexes, the care context table on its own customer-managed key, point in time recovery. |
| `atria-dev-identity` | The Cognito user pool and the patient, staff and admin app clients. |
| `atria-dev-api` | The REST API, the request authoriser, the service functions and the shared dependency layer. |
| `atria-dev-observability` | Alarms for the API, function errors, throttles, dead letter queues, SES bounces and SMS spend, one dashboard, and the CloudTrail trail. |
| `atria-dev-cost-guard` | The monthly budget with three actual thresholds and a forecast threshold. It leaves out credits and refunds, and needs `Project` to be an active cost allocation tag in Billing. |

The other stacks are `platform` (the dependency layer), `async` (messages and
reminders), `web` (Amplify Hosting) and `deploy-access` (the role GitHub Actions
takes). Production adds `firewall`, AWS WAF in front of the API. Nothing runs in
a VPC, so there is no network stack.

In development an administrator with an authenticator can open **Settings →
Payment sandbox → Create test checkout**, a made-up 500 XAF payment against
Fapshi's sandbox. Its test numbers are `670000000` for success and `670000001`
for failure. The credentials and the webhook are described in the main
[README](../README.md#when-something-goes-wrong).

## Running it

The `cdk` command runs `python app.py`, so the virtual environment has to be
active first:

```bash
.venv/Scripts/activate            # PowerShell: .venv\Scripts\Activate.ps1
cd infra
pytest
npx aws-cdk@2 synth
npx aws-cdk@2 deploy --all
```

`app.py` builds the Lambda assets before synthesising, so there is no separate
build step and no Docker. The build installs the dependency layer for the
Lambda platform rather than the machine doing the build, which is why a
compiled wheel such as `pydantic-core` works after deployment from Windows.

First deployment into a fresh account needs the CDK bootstrap stack:

```bash
npx aws-cdk@2 bootstrap aws://<account id>/<region>
```

## The other environments

`dev` is the default. Staging and production are chosen by name and need the
owner's values, listed in the main [README](../README.md#environments):

```bash
npx aws-cdk@2 synth -c environment=staging
python publish_web.py staging     # its web client, after its stacks are deployed
```

What differs is in `atria_infra/config.py`, and `tests/test_environments.py`
holds each difference that matters:

| | `dev` | `staging` | `production` |
| --- | --- | --- | --- |
| Stacks, tables, keys and accounts protected from deletion | no | yes | yes |
| Function and access logs kept | 1 month | 1 month | 1 year |
| Account trail kept | 1 year | 1 year | 2 years |
| Monthly budget, and SMS spend that raises an alarm | 25 and 5 USD | 25 and 5 USD | 100 and 50 USD |
| The budget counts | what is tagged Atria | the whole account | the whole account |
| Password sign-in for scripts | yes | no | no |
| Made-up payments | yes | no | no |
| Codes and invitations sent by | Cognito, 50 a day | the verified sender | the verified sender |
| Firewall in front of the API | no | no | yes |

## Conventions

Resource names carry the environment prefix (`atria-dev-`). Staging and
production still need an account each: the way GitHub signs in, the SMS settings
and SNS's delivery logs exist once in an account. No stack reads `os.environ`:
everything that differs between environments is in `atria_infra/config.py`.

`cdk-nag` is installed but not yet wired into synthesis. It runs as a review
step before the first deployment that carries real traffic, and its findings
either get fixed or get a suppression with a reason.
