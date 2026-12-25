/**
 * What to tell a person when Cognito refuses them.
 *
 * The pool is set to prevent user existence errors, so a wrong email and a
 * wrong password come back the same way and the message must not guess which.
 * The words are in src/i18n/locales/<language>/signIn.json, under "errors".
 */

import i18n from "../i18n";

const say = (key: string) => i18n.t(`errors.${key}`, { ns: "signIn" });

export function messageFor(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  // Cognito says "User is disabled." for an account an administrator deleted
  // (or suspended): it can be restored within 30 days, by the hospital.
  if (name === "NotAuthorizedException" && error instanceof Error && /disabled/i.test(error.message)) {
    return say("closed");
  }
  // Cognito: "Temporary password has expired and must be reset by an
  // administrator." The password was right but too old; saying it did not
  // match sent people round in circles (user, 2026-10-06).
  if (name === "NotAuthorizedException" && error instanceof Error && /temporary password has expired/i.test(error.message)) {
    return say("temporaryExpired");
  }
  if (name && i18n.exists(`errors.${name}`, { ns: "signIn" })) return say(name);
  // The library's own wiring ("No AmplifyContext available", a pool not
  // configured) means nothing to the person reading it (audit 2026-10-05).
  if (error instanceof Error && /amplify|user ?pool|not configured/i.test(`${name} ${error.message}`)) {
    return say("unavailable");
  }
  if (error instanceof Error && error.message && !/exception/i.test(error.message)) {
    return error.message;
  }
  return say("unknown");
}

export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "";
}
