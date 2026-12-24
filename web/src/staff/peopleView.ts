/**
 * The rules behind the Patients and Staff accounts pages, each a plain
 * function so it can be tested without a screen.
 */

import { type Appointment, ACTIVE_STATES } from "../patient/data";

const HERE: readonly string[] = ["ARRIVED", "IN_CONSULTATION"];

/**
 * A patient's visits, as their record shows them.
 *
 *   coming   still to happen or happening: the visit holds its time and has not ended,
 *            or the patient is here now; the nearest first
 *   history  everything else, cancelled visits included; the latest first
 */
export function visitsOf(visits: readonly Appointment[], now = Date.now()): { coming: Appointment[]; history: Appointment[] } {
  const open = (v: Appointment) => HERE.includes(v.state) || (ACTIVE_STATES.includes(v.state) && Date.parse(v.endAt) > now);
  return {
    coming: visits.filter(open).sort((a, b) => a.startAt.localeCompare(b.startAt)),
    history: visits.filter((v) => !open(v)).sort((a, b) => b.startAt.localeCompare(a.startAt)),
  };
}

/** Who can sign in: accounts in use, and those whose first password still waits. Suspended and deleted ones cannot. */
export function signInsOf(status: Record<string, number>): { able: number; awaiting: number } {
  const awaiting = status.awaiting ?? 0;
  return { able: (status.active ?? 0) + awaiting, awaiting };
}

/** Whole years on a date, or null when the birthday is not known. */
export function yearsOld(dateOfBirth: string | null | undefined, now = new Date()): number | null {
  if (!dateOfBirth) return null;
  const born = new Date(`${dateOfBirth}T12:00:00Z`);
  const before =
    now.getUTCMonth() < born.getUTCMonth() || (now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() < born.getUTCDate());
  return now.getUTCFullYear() - born.getUTCFullYear() - (before ? 1 : 0);
}
