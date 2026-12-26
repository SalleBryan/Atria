/**
 * What a unit's day asks of its manager, and in what order (tested in
 * UnitBoard.test.tsx). Each is a fact with someone to help, never a score:
 *
 *   away      a doctor is off, on leave or blocked at the time of a visit still
 *             expected with them: those patients would find nobody
 *   moves     visits whose time was taken away, still without a new one
 *   check     visits that ended with no arrival recorded (deskView.ts)
 *   payments  mobile payments nobody has answered for (paymentsView.ts)
 *   messages  messages that failed today, so the patient may not know
 *
 * What takes away a patient's visit comes before what is only missing on record.
 */

import { type Appointment, clock } from "../patient/data";
import { awayAllDay as allDayOff, type RosterRow } from "./rosterView";
import { sortDay } from "./deskView";

export type Need =
  | { id: "away"; clinicianProfileId: string; count: number; allDay: boolean }
  | { id: "moves"; count: number }
  | { id: "check"; count: number }
  | { id: "payments"; count: number }
  | { id: "messages"; count: number };

/** Not there at all that day, against a part of it blocked. */

/** Whether the doctor is not there at this visit's start, on the hospital's clock. */
export function awayAt(row: RosterRow, visit: Appointment): boolean {
  if (allDayOff(row)) return true;
  const start = clock.time(visit.startAt);
  return row.timeOff.some((off) => start >= (off.startTime ?? "") && start < (off.endTime ?? "24:00"));
}

export function needsOf(
  visits: readonly Appointment[],
  roster: readonly RosterRow[],
  failedMessages: number,
  at = Date.now(),
  payments = 0,
): Need[] {
  const day = sortDay(visits, at);
  const expected = day.due.filter((v) => v.state !== "DISRUPTED");
  const away: Need[] = roster
    .map((row) => ({
      id: "away" as const,
      allDay: allDayOff(row),
      clinicianProfileId: row.clinicianProfileId,
      count: expected.filter((v) => v.clinicianProfileId === row.clinicianProfileId && awayAt(row, v)).length,
    }))
    .filter((need) => need.count > 0)
    .sort((a, b) => b.count - a.count);
  const rest: Need[] = [
    { id: "moves", count: day.due.length - expected.length },
    { id: "check", count: day.check.length },
    { id: "payments", count: payments },
    { id: "messages", count: failedMessages },
  ];
  return [...away, ...rest.filter((need) => need.count > 0)];
}

/** The visits with those still open first, each part by time: what is over is only looked up. */
export function openFirst(visits: readonly Appointment[], at = Date.now()): Appointment[] {
  const day = sortDay(visits, at);
  const open = new Set([...day.here, ...day.due, ...day.check]);
  return [...day.all.filter((v) => open.has(v)), ...day.all.filter((v) => !open.has(v))];
}
