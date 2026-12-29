/**
 * How the web client speaks of a failed request (audit F16): what kind it
 * was, the plain words for it, and whether a write may have gone through.
 */

import i18next from "i18next";

import "../i18n";
import { ApiError } from "./client";

export type FailureKind = "offline" | "server" | "conflict" | "refused" | "other";

export interface Failure {
  kind: FailureKind;
  /** Plain words for the person, ending in a full stop. */
  text: string;
  /**
   * A write that left the device and was not answered: it may have gone
   * through. Never true for a read, nor for a request made while offline.
   */
  outcomeUnknown: boolean;
}

const TOO_MANY = 429;

/** Sorts any thrown value: no connection, server trouble or a server asking for a pause, a conflict, a refusal, or the rest. */
export function failureKind(error: unknown): FailureKind {
  if (!(error instanceof ApiError)) return "other";
  if (error.status === 0) return "offline";
  if (error.status === 409) return "conflict";
  if (error.status === 401 || error.status === 403) return "refused";
  // Too many requests (429): nothing was done, and the same thing works in a minute.
  if (error.status >= 500 || error.status === TOO_MANY) return "server";
  return "other";
}

type Said = "dropped" | "offlineWrite" | "offlineRead" | "timeout" | "server" | "busy" | "other";
const say = (what: Said): string => i18next.t(`common:failure.${what}`);

/**
 * The words for a failed request, in the reader's language. Callers add what is specific to their
 * screen (what was kept, where to look); this says what happened and, for a
 * write (`write: true`), whether the outcome is known.
 */
export function describeFailure(error: unknown, options: { write?: boolean; fallback?: string } = {}): Failure {
  const { write = false, fallback = say("other") } = options;
  const kind = failureKind(error);
  const outcomeUnknown = error instanceof ApiError && error.outcomeUnknown;
  if (kind === "offline") {
    return {
      kind,
      outcomeUnknown,
      text: outcomeUnknown ? say("dropped") : write ? say("offlineWrite") : say("offlineRead"),
    };
  }
  if (kind === "server") {
    return {
      kind,
      outcomeUnknown,
      text: say(outcomeUnknown ? "timeout" : (error as ApiError).status === TOO_MANY ? "busy" : "server"),
    };
  }
  const message = error instanceof Error && error.message ? error.message : fallback;
  return { kind, outcomeUnknown: false, text: /[.!?]$/.test(message) ? message : `${message}.` };
}

/** True when trying the same thing again later could succeed without the person changing anything. */
export const isTransient = (error: unknown): boolean => ["offline", "server"].includes(failureKind(error));

/** The longest a refusal may ask us to wait, whatever it says: its count starts again each minute. */
const LONGEST_WAIT_SECONDS = 60;

/**
 * Work through many requests in a row, such as a list being imported: when Atria
 * says that is too many at once, wait as long as it asks and send the same one
 * again. Safe for a write, since a request refused this way did nothing.
 */
export async function atItsPace<T>(send: () => Promise<T>, waits = 3): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (waits === 0 || !(error instanceof ApiError) || error.status !== TOO_MANY) throw error;
    const asked = Number((error.detail as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds) || 5;
    await new Promise((resolve) => window.setTimeout(resolve, Math.min(asked, LONGEST_WAIT_SECONDS) * 1000));
    return atItsPace(send, waits - 1);
  }
}
