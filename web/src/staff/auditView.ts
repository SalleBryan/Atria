/**
 * How the audit log reads (tested in AuditLog.test.tsx): entries under the day
 * they happened on the hospital's clock, and the name of what was touched.
 *
 * Only a unit, a clinician or a visit type is ever named. A patient is counted,
 * never named, because the console shows aggregates by default (FR-ADM-05).
 */

import { type AppointmentType, type Clinic, type Clinician, clock } from "../patient/data";
import { doctor } from "./data";

export interface AuditEntry {
  auditEntryId: string;
  occurredAt: string;
  actorPersonId: string;
  actorName: string;
  actorRole: string | null;
  action: string;
  kind: "READ" | "WRITE";
  subjectType: string;
  subjectId: string;
  clinicId: string | null;
  patientCount: number;
  reason: string | null;
  flags: string[];
  source: { ip: string };
}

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
  { subjectType, subjectId }: Pick<AuditEntry, "subjectType" | "subjectId">,
  places: { clinics: Clinic[]; clinicians: Clinician[]; types: AppointmentType[] } | undefined,
): string | null {
  if (subjectType === "CLINIC") return places?.clinics.find((c) => c.clinicId === subjectId)?.name ?? null;
  if (subjectType === "APPOINTMENT_TYPE") return places?.types.find((c) => c.appointmentTypeId === subjectId)?.name ?? null;
  if (subjectType !== "CLINICIAN") return null;
  const found = places?.clinicians.find((c) => c.clinicianProfileId === subjectId);
  return found ? doctor(found) : null;
}

/** An action's key in the translations, where a full stop would mean a level down. */
export const actionKey = (action: string) => action.replace(/\./g, "_");
