/**
 * Why a time was refused, when it is not simply that somebody took it.
 *
 * The API answers 409 for several reasons and names the rule it applied
 * (`detail.rule`). A page that reads every 409 as "just taken" sends a patient
 * after other times when the reason is their own visit, or an answer that is
 * still on its way. Nothing here means the time itself was taken.
 */

import type { TFunction } from "i18next";

import { api, ApiError } from "../api/client";
import { type Appointment, clock } from "../patient/data";
import { sentence } from "../staff/labels";

const RULES = [
  "PATIENT_HAS_VISIT",
  "CLINICIAN_NOT_WORKING",
  "VISIT_STARTED",
  "STILL_PROCESSING",
  "TURN_AFTER_CLOSING",
  "SESSION_CLOSED",
  "MISSED_VISITS",
  "INVITATION_CLOSED",
  "GUARDIAN_REQUIRED",
  // Met by staff only.
  "NOT_TODAY",
  "CALLED_FROM_QUEUE",
  "CLINICIAN_AWAY",
  "DOCTOR_HAS_PATIENT",
  "HELD_FOR_BOOKED_PATIENT",
  "PATIENTS_HERE",
  "UNDO_SAME_DAY",
  "NOTHING_TO_UNDO",
  "NOT_HERE",
] as const;
export type Refusal = (typeof RULES)[number];

interface Detail {
  rule?: string;
  startAt?: string;
  reference?: string;
  date?: string;
  position?: number;
  here?: number;
  noShows?: number;
  days?: number;
  bookWithinHours?: number;
}

/** The rule behind a refusal, or null when the time was taken or something else went wrong. */
export function refusalOf(caught: unknown): Refusal | null {
  if (!(caught instanceof ApiError)) return null;
  const rule = (caught.detail as Detail | undefined)?.rule;
  return RULES.find((known) => known === rule) ?? null;
}

/** The refusal in words. `t` is the visitPage namespace; staff read about the patient, a patient about themselves. */
export function refusalText(t: TFunction<"visitPage">, caught: unknown, reader: "patient" | "staff"): string | null {
  const rule = refusalOf(caught);
  if (!rule) return null;
  const { startAt, reference, date, position, here, noShows, days, bookWithinHours } = (caught as ApiError).detail as Detail;
  return t(`refused.${reader}.${rule}`, {
    at: startAt ? `${clock.day(startAt)}, ${clock.time(startAt)}` : "",
    reference: reference ?? "",
    day: date ? clock.day(`${date}T12:00:00Z`) : "",
    place: position ?? "",
    days: days ?? "",
    hours: bookWithinHours ?? "",
    ...(here === undefined && noShows === undefined ? {} : { count: here ?? noShows }),
  });
}

/** Whether it may have gone through all the same: it left the device and no answer came back. */
export const lost = (caught: unknown): boolean => caught instanceof ApiError && caught.outcomeUnknown;

/**
 * Why something a person asked for did not go through: the rule that refused
 * it, or that no answer came back and it may have gone through all the same,
 * or the API's own words.
 */
export function failureText(t: TFunction<"visitPage">, caught: unknown, otherwise: string, reader: "patient" | "staff"): string {
  const refused = refusalText(t, caught, reader);
  if (refused) return refused;
  if (lost(caught)) return t("refused.lost");
  return sentence(caught instanceof Error && caught.message.trim() ? caught.message : otherwise);
}

export const staffFailure = (t: TFunction<"visitPage">, caught: unknown, otherwise: string): string =>
  failureText(t, caught, otherwise, "staff");

/**
 * The visit as it stands, read after an answer was lost, or null when that
 * cannot be read either. What was asked for may be done already, and then
 * nobody needs to be told it failed.
 */
export const readBack = (appointmentId: string): Promise<Appointment | null> =>
  api<Appointment>(`/appointments/${encodeURIComponent(appointmentId)}`).catch(() => null);
