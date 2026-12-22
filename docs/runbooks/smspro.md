# Texting through SMSPRO

Decision: [ADR 0024](../adr/0024-texts-cost-what-they-must.md). Enter the values
directly in the consoles and keep them out of chat, files and terminal commands.

1. Open an account at smspro.cm and request the hospital's sender name. Approval by
   MTN and Orange can take up to 14 business days. The name must match the
   hospital's "SMS sender name" in Settings exactly, capitals included.
2. In the Developer Hub create a key limited to sending. A key starting with
   `smspro_test_` checks everything but sends nothing and costs nothing. Use one first.
3. In AWS Secrets Manager create `atria/<environment>/smspro` with two fields:
   `apiKey` and `webhookSecret`. For the first deploy, `webhookSecret` can be any
   long random value.
4. Set `sms_provider="smspro"` for the environment in
   `infra/atria_infra/config.py`, open a PR and deploy.
5. Register the `SmsproWebhookUrl` output of the API stack as a webhook in the
   Developer Hub, for `message.delivered` and `message.failed`. Put the secret it
   shows into `webhookSecret`. Running functions keep the old value until they are
   replaced, so deploy again or wait for them to recycle.
6. Raise "Daily SMS budget" in Settings to fit the hospital.
7. Text your own MTN and Orange phones and check that both arrive, under the right
   name, and show as delivered in Messages.

To go back, set `sms_provider="sns"` and deploy.

When texts stop: a 402 in the message log means the SMSPRO balance is empty, 401 a bad
key, 404 an unknown sender name, 429 the account's daily limit. Fix the cause, then
[redrive](redrive.md). A notice that is no longer true is skipped.
