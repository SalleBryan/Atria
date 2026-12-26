/**
 * How the audit log reads (tested in AuditLog.test.tsx): entries under the day
 * they happened on the hospital's clock, and the name of what was touched.
 *
 * Only a unit, a colleague or a visit type is ever named. A patient is counted,
 * never named, because the console shows aggregates by default (FR-ADM-05).
 */

import { type AppointmentType, type Clinic, type Clinician, clock } from "../patient/data";
import { doctor } from "./data";

export interface AuditEntry {
  auditEntryId: string;
  occurredAt: string;
  /** Empty for a sign-in that no staff account stands behind. */
  actorPersonId: string;
  actorName: string;
  actorRole: string | null;
  action: string;
  kind: "READ" | "WRITE" | "SIGN_IN";
  subjectType: string;
  subjectId: string;
  /** Whose staff account it was, as the API names it. */
  subjectName?: string | null;
  clinicId: string | null;
  patientCount: number;
  reason: string | null;
  /** What a role, a fee or a setting was, and what it became (FR-ACC-18). */
  changes?: Change[];
  flags: string[];
  /** `reportedIp` is the caller as the web host names them; `ip` is then the host itself. */
  source: { ip: string; reportedIp?: string | null };
}
export interface Change {
  field: string;
  before: unknown;
  after: unknown;
}

/** A recorded value short enough to read in a sentence; null for anything built of parts, which the export holds. */
export function plain(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined || value === "") return "";
  if (Array.isArray(value)) return value.every((v) => typeof v === "string") ? value.join(", ") : null;
  return typeof value === "object" ? null : (value as string | number | boolean);
}

/** A field's name in words when the translations have none: queueHoldMinutes reads as queue hold minutes. */
export const fieldWords = (field: string) => {
  const words = field.replace(/([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Entries by day, in the order they came: the newest day first. */
export function byDay(entries: readonly AuditEntry[]): { day: string; entries: AuditEntry[] }[] {
  const days: { day: string; entries: AuditEntry[] }[] = [];
  for (const entry of entries) {
    const day = clock.isoDate(entry.occurredAt);
    const last = days.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}

export function subjectName(
  { subjectType, subjectId, subjectName: colleague }: Pick<AuditEntry, "subjectType" | "subjectId" | "subjectName">,
  places: { clinics: Clinic[]; clinicians: Clinician[]; types: AppointmentType[] } | undefined,
): string | null {
  if (subjectType === "STAFF") return colleague ?? null;
  if (subjectType === "CLINIC") return places?.clinics.find((c) => c.clinicId === subjectId)?.name ?? null;
  if (subjectType === "APPOINTMENT_TYPE") return places?.types.find((c) => c.appointmentTypeId === subjectId)?.name ?? null;
  if (subjectType !== "CLINICIAN") return null;
  const found = places?.clinicians.find((c) => c.clinicianProfileId === subjectId);
  return found ? doctor(found) : null;
}

/** An action's key in the translations, where a full stop would mean a level down. */
export const actionKey = (action: string) => action.replace(/\./g, "_");
