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

const RULES = ["PATIENT_HAS_VISIT", "CLINICIAN_NOT_WORKING", "VISIT_STARTED", "STILL_PROCESSING"] as const;
export type Refusal = (typeof RULES)[number];

interface Detail {
  rule?: string;
  startAt?: string;
  reference?: string;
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
  const { startAt, reference } = (caught as ApiError).detail as Detail;
  return t(`refused.${reader}.${rule}`, {
    at: startAt ? `${clock.day(startAt)}, ${clock.time(startAt)}` : "",
    reference: reference ?? "",
  });
}
