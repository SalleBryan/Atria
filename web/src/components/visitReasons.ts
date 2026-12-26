/**
 * Why staff cancel or move a visit. The record keeps the English label, as it
 * always has, so the audit log reads the same whoever wrote it; a screen shows
 * the reader's own words for it (visitPage.reason in the locale files).
 */

export type Side = "PATIENT" | "CLINIC";

export interface VisitReason {
  /** The name of its words in the locale files. */
  key: string;
  /** What is recorded. */
  label: string;
  /** Whose doing it is; null where staff must say. */
  by: Side | null;
}

const OTHER: VisitReason = { key: "other", label: "Other", by: null };

export const CANCEL_REASONS: readonly VisitReason[] = [
  { key: "unavailable", label: "Clinician unavailable", by: "CLINIC" },
  { key: "called", label: "Patient called to cancel", by: "PATIENT" },
  { key: "double", label: "Double booking", by: "CLINIC" },
  { key: "closed", label: "Unit closure", by: "CLINIC" },
  { key: "unneeded", label: "No longer needed", by: "PATIENT" },
  OTHER,
];

export const MOVE_REASONS: readonly VisitReason[] = [
  { key: "asked", label: "Patient asked to move it", by: "PATIENT" },
  { key: "unavailable", label: "Clinician unavailable", by: "CLINIC" },
  { key: "double", label: "Double booking", by: "CLINIC" },
  { key: "schedule", label: "Unit schedule changed", by: "CLINIC" },
  OTHER,
];

/** Why a patient cancels their own visit; they need not say. */
export const PATIENT_REASONS = [
  { key: "better", label: "Feeling better" },
  { key: "clash", label: "Schedule clash" },
  { key: "cost", label: "Cost" },
  { key: "elsewhere", label: "Booked elsewhere" },
  { key: "other", label: "Other" },
] as const;

/** The key of a recorded reason, or undefined for one written by hand. */
export const reasonKey = (recorded: string) =>
  [...CANCEL_REASONS, ...MOVE_REASONS, ...PATIENT_REASONS].find((r) => r.label === recorded)?.key;
