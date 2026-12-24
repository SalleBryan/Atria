/**
 * The rules behind the week view (WeekView.tsx), kept apart so they are tested
 * without a screen: which days and hours the calendar spans, how visits at one
 * time share a column, and how full a clinician's week is.
 */

import type { Appointment, Clinic, Clinician } from "../patient/data";
import { clock } from "../patient/data";
import { CANCELLED_STATES, minutesOf, shiftDate } from "./data";
import { groupOf } from "./deskView";
import { staffState, type Tone } from "./labels";

/** Minutes since midnight in "07:30". */
export function toMinutes(hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number) as [number, number];
  return hours * 60 + minutes;
}

/** Minutes since midnight of an instant, on the hospital's clock. */
export const minuteOfDay = (instant: string | Date) => toMinutes(clock.time(instant));

/** Monday is 0, as the units' opening hours are kept. */
export const weekdayOf = (date: string) => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;

/** Monday to Saturday, and Sunday when a unit opens on it, someone is booked on it or it was asked for. */
export function daysOf(monday: string, visits: readonly Appointment[], units: readonly Clinic[], asked: string): string[] {
  const sunday = shiftDate(monday, 6);
  const days = Array.from({ length: 6 }, (_, i) => shiftDate(monday, i));
  const open = asked === sunday || units.some((u) => u.openingHours?.["6"]) || visits.some((v) => clock.isoDate(v.startAt) === sunday);
  return open ? [...days, sunday] : days;
}

/** Shown when no unit has said when it opens. */
const USUAL = { start: "08:00", end: "17:00" };

/** The whole hours the calendar spans: the opening hours, widened to hold any visit outside them. */
export function hoursOf(units: readonly Clinic[], visits: readonly Appointment[]): { from: number; to: number } {
  const open = units.flatMap((u) => Object.values(u.openingHours ?? {}));
  const hours = open.length ? open : [USUAL];
  const starts = visits.map((v) => minuteOfDay(v.startAt));
  const ends = visits.map((v) => minuteOfDay(v.startAt) + minutesOf(v));
  const from = Math.min(...hours.map((h) => toMinutes(h.start)), ...starts);
  const to = Math.max(...hours.map((h) => toMinutes(h.end)), ...ends);
  return { from: Math.floor(from / 60), to: Math.min(24, Math.ceil(to / 60)) };
}

export interface Placed {
  visit: Appointment;
  lane: number;
  of: number;
}
/** Visits there was no room to draw, starting in the same hour. */
export interface Rest {
  count: number;
  from: number;
  to: number;
  lane: number;
  of: number;
}

/**
 * One day's visits placed side by side where they overlap. A visit drawn
 * taller than it lasts (`least` minutes, so it can be read and pressed) counts
 * as lasting that long. Where more than `room` would stand side by side, the
 * last lane says how many more there are, hour by hour.
 */
export function placeDay(visits: readonly Appointment[], room: number, least: number): { placed: Placed[]; rest: Rest[] } {
  const placed: Placed[] = [];
  const rest: Rest[] = [];
  let group: Placed[] = [];
  let ends: number[] = [];
  const start = (v: Appointment) => minuteOfDay(v.startAt);
  const end = (v: Appointment) => start(v) + Math.max(least, minutesOf(v));

  const close = () => {
    const full = ends.length > room;
    const of = Math.min(ends.length, room);
    const hidden = new Map<number, Rest>();
    for (const entry of group) {
      if (!full || entry.lane < room - 1) {
        placed.push({ ...entry, of });
        continue;
      }
      const hour = Math.floor(start(entry.visit) / 60);
      const known = hidden.get(hour);
      if (known) {
        known.count += 1;
        known.to = Math.max(known.to, end(entry.visit));
      } else hidden.set(hour, { count: 1, from: start(entry.visit), to: end(entry.visit), lane: room - 1, of });
    }
    const kept = [...hidden.values()].sort((a, b) => a.from - b.from);
    // Each hour's count stops where the next one starts.
    kept.forEach((one, i) => rest.push({ ...one, to: Math.min(one.to, kept[i + 1]?.from ?? one.to) }));
    group = [];
    ends = [];
  };

  for (const visit of [...visits].sort((a, b) => a.startAt.localeCompare(b.startAt))) {
    if (ends.length && start(visit) >= Math.max(...ends)) close();
    let lane = ends.findIndex((until) => until <= start(visit));
    if (lane === -1) lane = ends.length;
    ends[lane] = end(visit);
    group.push({ visit, lane, of: 1 });
  }
  close();
  return { placed, rest };
}

export interface Load {
  clinician: Clinician;
  unit: Clinic | undefined;
  /** Visits not cancelled, and the minutes they take. */
  visits: number;
  minutes: number;
  /** Those minutes against the unit's opening hours over the week; null where the unit has not said them. */
  share: number | null;
}

/**
 * How full each clinician's week is: the minutes booked with them, cancelled
 * visits left out, against the opening hours of their unit over the seven
 * days. The fullest first. A clinician who has left the directory is measured
 * against the unit their visits are in.
 */
export function loadsOf(
  clinicians: readonly Clinician[],
  visits: readonly Appointment[],
  units: readonly Clinic[],
  monday: string,
  name: (c: Clinician) => string,
): Load[] {
  return clinicians
    .map((clinician) => {
      const theirs = visits.filter((v) => v.clinicianProfileId === clinician.clinicianProfileId && !CANCELLED_STATES.includes(v.state));
      const unitId = clinician.clinicId ?? theirs[0]?.clinicId;
      const unit = units.find((u) => u.clinicId === unitId);
      const open = Array.from({ length: 7 }, (_, i) => unit?.openingHours?.[String(weekdayOf(shiftDate(monday, i)))]).reduce(
        (sum, hours) => sum + (hours ? toMinutes(hours.end) - toMinutes(hours.start) : 0),
        0,
      );
      const minutes = theirs.reduce((sum, v) => sum + minutesOf(v), 0);
      return { clinician, unit, visits: theirs.length, minutes, share: open ? minutes / open : null };
    })
    .sort((a, b) => b.minutes - a.minutes || name(a.clinician).localeCompare(name(b.clinician)));
}

/** The colour of a visit in the calendar. One nobody recorded an arrival for asks for a look. */
export const toneOf = (visit: Appointment, now = Date.now()): Tone =>
  groupOf(visit, now) === "check" ? "awaiting" : staffState(visit.state).tone;
