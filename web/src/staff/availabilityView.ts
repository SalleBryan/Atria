/**
 * What a clinician's hours and time off say (staff/Availability.tsx), worked
 * out from the server's answer (services/directory/availability.py): the
 * week's total, what has been changed and may be saved, and what today is.
 */

import type { Hours, Week } from "../components/WeekHours";
import { toMinutes } from "./weekRules";

export type Kind = "BLOCK" | "LEAVE" | "UNAVAILABLE";

export interface TimeOff {
  groupId: string;
  kind: Kind;
  from: string;
  to: string;
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
}

export interface Availability {
  clinicianProfileId: string;
  usesUnitHours: boolean;
  hours: Hours;
  unitHours: Hours;
  timeOff: TimeOff[];
  /** The unit's managers by name: the only people who may change any of this. */
  managers: string[];
  hoursChangedAt: string | null;
  visitsOutside: VisitOutside[];
}

/** A visit still booked at a time the hours no longer cover. */
export interface VisitOutside {
  appointmentId: string;
  reference: string | null;
  startAt: string;
  endAt: string;
}

/**
 * Whether time off is this reader's to give back: the manager's always, and
 * today's absence for whoever may report one (guard rule SAME_DAY_ABSENCE).
 */
export const mayGive = (off: TimeOff, may: { writes: boolean; reports: boolean }, date: string): boolean =>
  may.writes || (may.reports && off.kind === "UNAVAILABLE" && off.from === date && off.to === date);

/** The same colours as the roster's. */
export const KIND_TONE: Record<Kind, string> = { BLOCK: "neutral", LEAVE: "awaiting", UNAVAILABLE: "cancelled" };

/** The longest leave one request covers (core/schedule.py::MAX_LEAVE_DAYS). */
export const MAX_LEAVE_DAYS = 62;

/** The hours that apply: their own, or the unit's when they have none. */
export const hoursInForce = (found: Availability): Hours => (found.usesUnitHours ? found.unitHours : found.hours);

/** Days worked and minutes in a week. */
export function totalOf(week: Week): { days: number; minutes: number } {
  const worked = Object.values(week).filter((day) => day.on && day.end > day.start);
  return { days: worked.length, minutes: worked.reduce((sum, day) => sum + toMinutes(day.end) - toMinutes(day.start), 0) };
}

/** The weekdays that differ. A day off is a day off, whatever times it keeps for later. */
export function changedDays(was: Week, now: Week): string[] {
  return Object.keys(now).filter((day) => {
    const [a, b] = [was[day], now[day]];
    if (!a || !b || a.on !== b.on) return true;
    return b.on && (a.start !== b.start || a.end !== b.end);
  });
}

/**
 * Why a week cannot be saved. A week with no day at all is refused here
 * because the server reads "no hours of their own" as the unit's opening
 * hours: saving it would open every day instead of closing them.
 */
export function wrongWith(week: Week): { kind: "none" } | { kind: "backwards"; day: string } | null {
  const backwards = Object.entries(week).find(([, day]) => day.on && day.end <= day.start);
  if (backwards) return { kind: "backwards", day: backwards[0] };
  return Object.values(week).some((day) => day.on) ? null : { kind: "none" };
}

/** Whether time off is under way at this moment. */
export const isNow = (off: TimeOff, date: string, time: string): boolean =>
  off.from <= date && date <= off.to && (!off.startTime || !off.endTime || (off.startTime <= time && time < off.endTime));

/** Soonest first, and within a day the earliest. */
export const inOrder = (items: readonly TimeOff[]): TimeOff[] =>
  [...items].sort((a, b) => a.from.localeCompare(b.from) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));

/** Today in one line: away, off, or working from when to when. */
export function todayOf(
  hours: Hours,
  timeOff: readonly TimeOff[],
  { date, time, weekday }: { date: string; time: string; weekday: number },
): { kind: "away"; off: TimeOff } | { kind: "off" } | { kind: "works"; start: string; end: string } {
  const day = hours[String(weekday)];
  if (!day) return { kind: "off" };
  // Once the day is over, an hour off in the evening changes nothing.
  const off = timeOff.find((item) => isNow(item, date, time) && (!item.startTime || time < day.end));
  return off ? { kind: "away", off } : { kind: "works", ...day };
}

/** How many days leave covers, both ends counted. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;
