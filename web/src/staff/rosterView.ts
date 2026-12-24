/**
 * What a unit's roster says (staff/Roster.tsx), worked out from the server's
 * rows (services/directory/roster.py) and nothing else: who works, how the day
 * is drawn, and the one line that sums it up.
 */

import { toMinutes } from "./weekRules";

export interface RosterRow {
  clinicianProfileId: string;
  givenName: string | null;
  familyName: string | null;
  specialty: string | null;
  status: "OFF" | "LEAVE" | "UNAVAILABLE" | "LATER" | "ON_SHIFT" | "FINISHED" | "SCHEDULED";
  startsAt: string | null;
  endsAt: string | null;
  timeOff: { kind: string; startTime: string | null; endTime: string | null }[];
  visits: number;
  bookedMinutes: number;
  workingMinutes: number;
  load: number | null;
}

export interface Roster {
  clinicId: string;
  date: string;
  clinicians: RosterRow[];
  onShift: number;
}

export const STATUS_TONE: Record<RosterRow["status"], string> = {
  ON_SHIFT: "confirmed",
  LATER: "booked",
  SCHEDULED: "booked",
  UNAVAILABLE: "cancelled",
  FINISHED: "neutral",
  LEAVE: "awaiting",
  OFF: "neutral",
};

/** The day is nearly full from here: the bar changes colour. */
export const NEARLY_FULL = 0.85;

/** Not there at any time of the day: a day off, or time off with no hours to it. */
export const awayAllDay = (row: RosterRow) => row.status === "OFF" || row.status === "LEAVE" || row.timeOff.some((off) => !off.startTime);

export type Show = "all" | "working" | "away";

/**
 * Who works at some time of the day, and who does not. A doctor who has
 * finished, or whose time is blocked just now, still works that day.
 */
export function sortRoster(rows: readonly RosterRow[]): Record<Show, RosterRow[]> {
  return { all: [...rows], working: rows.filter((r) => !awayAllDay(r)), away: rows.filter(awayAllDay) };
}

/** The line over the list. On another day than today only the number who work is known. */
export type Summary =
  | { kind: "now"; count: number; of: number }
  | { kind: "next"; row: RosterRow }
  | { kind: "over" }
  | { kind: "pause" }
  | { kind: "day"; count: number; of: number }
  | { kind: "nobody" };

export function summaryOf(rows: readonly RosterRow[], isToday: boolean): Summary {
  const { working } = sortRoster(rows);
  if (!working.length) return { kind: "nobody" };
  if (!isToday) return { kind: "day", count: working.length, of: rows.length };
  const now = working.filter((r) => r.status === "ON_SHIFT").length;
  if (now) return { kind: "now", count: now, of: rows.length };
  // Between two stretches of work, such as a lunch hour everyone blocks.
  if (working.some((r) => r.status === "UNAVAILABLE")) return { kind: "pause" };
  const next = working.filter((r) => r.status === "LATER").sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""))[0];
  return next ? { kind: "next", row: next } : { kind: "over" };
}

/** Whole hours that hold every doctor's day, so all of them are drawn to one scale. */
export function spanOf(rows: readonly RosterRow[]): { from: number; to: number } | null {
  const worked = rows.filter((r) => r.startsAt && r.endsAt && !awayAllDay(r));
  if (!worked.length) return null;
  return {
    from: Math.floor(Math.min(...worked.map((r) => toMinutes(r.startsAt as string))) / 60) * 60,
    to: Math.ceil(Math.max(...worked.map((r) => toMinutes(r.endsAt as string))) / 60) * 60,
  };
}

/** Where a stretch of time falls on that scale, as percentages; nothing when it falls outside. */
export function placeOf(span: { from: number; to: number }, start: number, end: number): { left: number; width: number } | null {
  const from = Math.max(start, span.from);
  const to = Math.min(end, span.to);
  if (to <= from) return null;
  const whole = span.to - span.from;
  return { left: ((from - span.from) / whole) * 100, width: ((to - from) / whole) * 100 };
}

/** The hours written over the chart: every hour, or fewer when the day is long. */
export function hoursOn(span: { from: number; to: number }, most = 6): number[] {
  const count = (span.to - span.from) / 60;
  const step = Math.ceil(count / most);
  return Array.from({ length: Math.floor(count / step) + 1 }, (_, i) => span.from + i * step * 60).filter((at) => at < span.to);
}
