/**
 * A week of hours, shared by a clinician's working hours (staff/Availability.tsx)
 * and a unit's opening hours (staff/SettingsLists.tsx), so the two read and are
 * sent the same. Weekday 0 is Monday, as the API counts.
 */

import { halfHours, type PickerOption } from "./Pickers";

export type Hours = Record<string, { start: string; end: string }>;
export type Week = Record<string, { on: boolean; start: string; end: string }>;

/** Half hours, plus a saved time that is not on one, so it is never shown as blank. */
export function timeOptions(current: string): PickerOption[] {
  const times = halfHours();
  return times.some((t) => t.id === current) ? times : [...times, { id: current, label: current }].sort((a, b) => a.id.localeCompare(b.id));
}

export function weekFrom(hours: Hours | null | undefined, fallback = { start: "08:00", end: "16:00" }): Week {
  return Object.fromEntries(
    Array.from({ length: 7 }, (_, day) => {
      const span = hours?.[String(day)];
      return [String(day), { on: Boolean(span), start: span?.start ?? fallback.start, end: span?.end ?? fallback.end }];
    }),
  );
}

/** The week as the API takes it: each weekday its span, or null for a day off. */
export function daysOf(week: Week): Record<string, { start: string; end: string } | null> {
  return Object.fromEntries(Object.entries(week).map(([day, v]) => [day, v.on ? { start: v.start, end: v.end } : null]));
}
