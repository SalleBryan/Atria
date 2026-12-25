/**
 * Why a time was refused, when it is not simply that somebody took it.
 *
 * The API answers 409 for several reasons and names the rule it applied
 * (`detail.rule`). A page that reads every 409 as "just taken" sends a patient
 * after other times when the reason is their own visit, or an answer that is
 * still on its way. Nothing here means the time itself was taken.
 */

import type { TFunction } from "i18next";

import { ApiError } from "../api/client";
import { clock } from "../patient/data";
import { sentence } from "../staff/labels";

const RULES = [
  "PATIENT_HAS_VISIT",
  "CLINICIAN_NOT_WORKING",
  "VISIT_STARTED",
  "STILL_PROCESSING",
  "TURN_AFTER_CLOSING",
  // Met by staff only.
  "NOT_TODAY",
  "CALLED_FROM_QUEUE",
  "CLINICIAN_AWAY",
  "DOCTOR_HAS_PATIENT",
  "HELD_FOR_BOOKED_PATIENT",
  "PATIENTS_HERE",
  "SESSION_CLOSED",
] as const;
export type Refusal = (typeof RULES)[number];

interface Detail {
  rule?: string;
  startAt?: string;
  reference?: string;
  date?: string;
  position?: number;
  here?: number;
}

/** The rule behind a refusal, or null when the time was taken or something else went wrong. */
export function refusalOf(caught: unknown): Refusal | null {
  if (!(caught instanceof ApiError) || caught.status !== 409) return null;
  const rule = (caught.detail as Detail | undefined)?.rule;
  return RULES.find((known) => known === rule) ?? null;
}

/** The refusal in words. `t` is the visitPage namespace; staff read about the patient, a patient about themselves. */
export function refusalText(t: TFunction<"visitPage">, caught: unknown, reader: "patient" | "staff"): string | null {
  const rule = refusalOf(caught);
  if (!rule) return null;
  const { startAt, reference, date, position, here } = (caught as ApiError).detail as Detail;
  return t(`refused.${reader}.${rule}`, {
    at: startAt ? `${clock.day(startAt)}, ${clock.time(startAt)}` : "",
    reference: reference ?? "",
    day: date ? clock.day(`${date}T12:00:00Z`) : "",
    place: position ?? "",
    ...(here === undefined ? {} : { count: here }),
  });
}

/**
 * Why something staff recorded did not go through: the rule that refused it,
 * or that no answer came back and it may have gone through all the same, or
 * the API's own words.
 */
export function staffFailure(t: TFunction<"visitPage">, caught: unknown, otherwise: string): string {
  const refused = refusalText(t, caught, "staff");
  if (refused) return refused;
  if (caught instanceof ApiError && caught.outcomeUnknown) return t("refused.lost");
  return sentence(caught instanceof Error && caught.message.trim() ? caught.message : otherwise);
}
