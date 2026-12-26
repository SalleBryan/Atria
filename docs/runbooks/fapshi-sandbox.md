# Fapshi sandbox

Atria's development admin console can create a synthetic 500 XAF checkout. Its
Lambda has a separate DynamoDB table and server-side sandbox credentials. Access
requires a tenant administrator with an authenticator. [ADR 0023](../adr/0023-visit-fees-by-mobile-money.md) also allows patients to
pay a visit fee through Fapshi Direct Pay. Development uses the sandbox host.
The Lambda reads the visit and fee band, and stores attempts in a separate
table without writing bookings or the fee ledger.

## Enter the sandbox credentials

1. In the [Fapshi dashboard](https://dashboard.fapshi.com/), choose **Developers**,
   open the dedicated test collection service, and open its **Sandbox** tab.
   Copy the API User and API Key from that tab. The key starts with `FAK_TEST_`.
   Regenerate the test key if it was shared. [Fapshi service setup](https://docs.fapshi.com/en/api-reference/create-a-service)
2. Generate a fresh random webhook secret in a password manager, using at least
   32 alphanumeric characters. Keep it for the Fapshi webhook setup below.
3. In the Atria development account, open [Secrets Manager in us-east-1](https://us-east-1.console.aws.amazon.com/secretsmanager/listsecrets?region=us-east-1).
   Choose **Store a new secret**, select **Other type of secret**, and enter
   these case-sensitive key/value pairs.

   | Key | Value |
   | --- | --- |
   | `apiuser` | API User from the collection service's **Sandbox** tab |
   | `apikey` | API Key from the same **Sandbox** tab |
   | `webhookSecret` | The random value generated in step 2 |

4. Choose the default encryption key `aws/secretsmanager`. Set **Secret name**
   to `atria/sandbox/fapshi` and choose **Store**. If the secret already exists,
   use **Retrieve secret value**, then **Edit**. Enter the values directly in
   the consoles and keep them out of chat, files and terminal commands.
   [AWS Secrets Manager setup](https://docs.aws.amazon.com/secretsmanager/latest/userguide/create_secret.html)

The Lambda reads the current secret at runtime. Rotation takes effect on the
next request. Update both Secrets Manager and Fapshi when rotating the shared
webhook secret.

## Deploy and register the webhook

The regular dev deployment creates the routes and sandbox table in
`atria-dev-api` and publishes the admin UI to Amplify. After that deployment,
open **CloudFormation → atria-dev-api → Outputs** in `us-east-1` and copy
`FapshiWebhookUrl`. It points to API Gateway and ends in `/dev/webhooks/fapshi`. The Amplify site URL is the web app, not the webhook destination.

In Fapshi's dedicated test collection service, set the **Webhook URL** to that
output and the **Webhook secret** to the same value as `webhookSecret` in
Secrets Manager. Fapshi sends the secret in the `x-wh-secret` header.
[Fapshi webhook configuration](https://docs.fapshi.com/en/api-reference/endpoint/webhook)

## Run a synthetic checkout

1. Sign in to the dev web app as a tenant administrator with an authenticator.
   Go to **Settings → Payment sandbox → Create test checkout**.
2. Choose **Open test checkout**. Use Fapshi's MTN sandbox number `670000000`
   for success or `670000001` for failure. If checkout asks for a name or email,
   use a fictional name and an address under `example.com`.
   [Fapshi sandbox test numbers](https://docs.fapshi.com/en/api-reference/preliminary-knowledge/environment)
3. Return to the same Atria tab and choose **Check status**. Check the Fapshi
   dashboard for webhook delivery. Space status checks at least ten seconds
   apart. A failed hosted attempt can be retried on the same link until it
   expires. For a separate failure exercise after success, create a fresh test
   checkout. [Fapshi status API](https://docs.fapshi.com/en/api-reference/endpoint/payment-status) ·
   [Fapshi transaction handling](https://docs.fapshi.com/en/api-reference/preliminary-knowledge/transaction-handling)

## Reconcile errors

Atria sends checkout creation at most once per attempt ID. If a request times
out, check status on that attempt. The status route can recover the provider's
transaction ID after a lost initiation response. If Fapshi returns the
transaction without a checkout URL, use the test service dashboard to review
it. A creation refusal is safe to retry with a fresh attempt ID after resolving
the error.

A `503` means the sandbox credentials are missing or invalid. A `502` means
the provider call failed or its response could not be verified. If Lambda logs
show Fapshi returned `403` on initiation, check the credentials and the test
service's IP allowlist. The development Lambda has dynamic egress addresses.
A `429` means the request hit a rate limit. Fapshi sends each webhook once.
Use a dashboard resend or **Check status** after a delivery failure.
[Fapshi API errors](https://docs.fapshi.com/en/api-reference/preliminary-knowledge/request-status) ·
[Fapshi webhook delivery](https://docs.fapshi.com/en/api-reference/endpoint/webhook)

## Pay for an appointment in development

1. Open a synthetic patient visit with a fee of at least 100 XAF. Enter
   Fapshi's test number `670000000` for success or `670000001` for failure and
   choose **Pay ... with mobile money**. No physical phone is needed in the
   sandbox.
2. Leave the tab visible. It checks Atria every five seconds. Atria limits
   provider status calls and also reconciles authenticated webhooks. The
   patient can try again after a failed prompt. If initiation is uncertain,
   check the original attempt; do not create another prompt manually.
3. Open the same visit at the desk. **Paid in full** appears only after Fapshi
   confirms the full amount. **Check again** refreshes the desk view.

## A payment with no answer

Each payment arranges its own checks, in the schedule group
`atria-<environment>-payment-checks`: 10 minutes after it starts, then an hour
later, then a day later (`payment_check_minutes` in `infra/atria_infra/config.py`).
A payment already settled ends the first one with a single read.

One that is still open after the last appears under **Payments** for the unit's
receptionists and manager, and for administrators; their first page points to it.

1. Choose **Check again**. Atria asks Fapshi, and an answer takes the payment off.
2. With still no answer, find the payment in the Fapshi dashboard by the masked
   number, the amount and the time.
3. If Fapshi shows it as paid, **Check again** marks the visit paid once Fapshi's
   status route says so. Nobody can mark a payment paid by hand.
4. If Fapshi has no such payment, choose **No money taken** and say what was found.
   The patient can then pay again.

**Paid twice** means the visit was already paid by another prompt. Give the second
amount back through Fapshi or in cash, then choose **Money given back**.

To see it in development, start a payment and do not answer it: put a short
`payment_check_minutes` such as `(1, 1, 1)` in the environment while testing.

## Production setup

Enable `fapshi_live` only on a `production` environment after Fapshi confirms
Direct Pay for the collection service. Store live credentials in
`atria/production/fapshi` and register the production stack's
`FapshiWebhookUrl` and a separate webhook secret in that service. The
production environment uses `live.fapshi.com`, rejects sandbox keys, retains
payment records and does not expose the admin test checkout. The production
option is off by default.
