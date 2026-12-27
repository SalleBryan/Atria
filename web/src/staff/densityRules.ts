/**
 * The rules behind the month and the year (MonthYear.tsx), kept apart so they
 * are tested without a screen: which dates each spans, how full a day is, and
 * which of the four shades says so (FR-VIS-09).
 */

import { shiftDate } from "./data";
import { weekdayOf } from "./weekRules";

/** One date's counts, as GET /clinics/{id}/days and /clinicians/{id}/days give them. */
export interface DayCount {
  date: string;
  booked: number;
  cancelled: number;
  /** The time the booked visits take, and the time there is to book. */
  minutes: number;
  openMinutes: number;
}

/**
 * How full a day is, from the time booked out of the opening hours: the first
 * shade up to a quarter, the second to a half, the third to three quarters and
 * the last beyond that.
 */
export const BANDS: readonly number[] = [0.25, 0.5, 0.75];
export type Level = 0 | 1 | 2 | 3 | 4;

export type Range = "day" | "week" | "month" | "year";
export const RANGES: readonly Range[] = ["day", "week", "month", "year"];
const PAGES: Record<Range, string> = {
  day: "/console",
  week: "/console/week",
  month: "/console/month",
  year: "/console/year",
};

/** The schedule over a range that holds a date, keeping the unit and the clinician chosen. */
export function scheduleAt(range: Range, { date, clinic, clinician }: { date: string; clinic?: string | null; clinician?: string | null }) {
  const asked = new URLSearchParams({ date, ...(clinic ? { clinic } : {}), ...(clinician ? { clinician } : {}) });
  return `${PAGES[range]}?${asked}`;
}

/** The first and last date of the month, or the year, that holds a date. */
export function spanOf(range: "month" | "year", date: string): { from: string; to: string } {
  const year = date.slice(0, 4);
  if (range === "year") return { from: `${year}-01-01`, to: `${year}-12-31` };
  const from = `${date.slice(0, 7)}-01`;
  return { from, to: shiftDate(moved("month", from, 1), -1) };
}

/** The first day of the month, or the year, so many before or after. */
export function moved(range: "month" | "year", date: string, by: number): string {
  const [year, month] = date.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(range === "year" ? year + by : year, range === "year" ? 0 : month - 1 + by, 1)).toISOString().slice(0, 10);
}

/** The places before the first of a month in a week that starts on Monday. */
export const blanksBefore = (first: string) => weekdayOf(first);

/** Several units' days as one: the whole hospital, date by date. */
export function addUp(parts: readonly (readonly DayCount[])[]): DayCount[] {
  const byDate = new Map<string, DayCount>();
  for (const day of parts.flat()) {
    const sum = byDate.get(day.date);
    if (!sum) byDate.set(day.date, { ...day });
    else {
      sum.booked += day.booked;
      sum.cancelled += day.cancelled;
      sum.minutes += day.minutes;
      sum.openMinutes += day.openMinutes;
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** The time booked out of the time there was; null where there was none to book. */
export const shareOf = (day: Pick<DayCount, "minutes" | "openMinutes">) => (day.openMinutes ? day.minutes / day.openMinutes : null);

/** A day's shade. Somebody booked while the unit is closed still shows, in the first. */
export function levelOf(day: DayCount): Level {
  if (!day.booked) return 0;
  const share = shareOf(day) ?? 0;
  return (1 + BANDS.filter((band) => share > band).length) as Level;
}

export interface Totals {
  booked: number;
  cancelled: number;
  share: number | null;
  /** The day with the most visits, the first of them where several have as many. */
  busiest: DayCount | null;
}

/** What a run of days comes to. Days still ahead count too: they are booked already. */
export function totalsOf(days: readonly DayCount[]): Totals {
  const sum = (of: (d: DayCount) => number) => days.reduce((total, day) => total + of(day), 0);
  const most = days.reduce<DayCount | null>((best, day) => (day.booked > (best?.booked ?? 0) ? day : best), null);
  return {
    booked: sum((d) => d.booked),
    cancelled: sum((d) => d.cancelled),
    share: shareOf({ minutes: sum((d) => d.minutes), openMinutes: sum((d) => d.openMinutes) }),
    busiest: most,
  };
}

/** A year's days, month by month. */
export function monthsOf(days: readonly DayCount[]): { first: string; days: DayCount[] }[] {
  const months: { first: string; days: DayCount[] }[] = [];
  for (const day of days) {
    const first = `${day.date.slice(0, 7)}-01`;
    const last = months.at(-1);
    if (last?.first === first) last.days.push(day);
    else months.push({ first, days: [day] });
  }
  return months;
}

/** Run each of these, so many at a time, and answer in their own order. */
export async function fewAtOnce<T, R>(items: readonly T[], most: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const found: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      found[at] = await run(items[at] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(most, items.length) }, worker));
  return found;
}
