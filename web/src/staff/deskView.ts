/**
 * How the front desk's day is sorted, from what each visit is waiting for.
 *
 *   due    still expected: the visit holds its time and that time has not run out
 *   here   arrived, or with the clinician
 *   check  never recorded as arrived, and the no-show grace has passed (FR-STF-05,
 *          the same rule as noShowDue): the desk is asked whether they came
 *   done   attended, missed or cancelled
 *
 * A procedure request made before ADR 0025 has no time, so it is on no list here.
 */

import type { Appointment } from "../patient/data";
import { noShowDue } from "./data";

export type DeskGroup = "due" | "here" | "check" | "done";

const HERE: readonly string[] = ["ARRIVED", "IN_CONSULTATION"];
const SCHEDULED: readonly string[] = ["BOOKED", "CONFIRMED", "RESCHEDULED", "DISRUPTED"];

export function groupOf(visit: Appointment, now = Date.now()): DeskGroup {
  if (HERE.includes(visit.state)) return "here";
  if (!SCHEDULED.includes(visit.state)) return "done";
  return noShowDue(visit, now) ? "check" : "due";
}

export interface DeskDay {
  all: Appointment[];
  due: Appointment[];
  here: Appointment[];
  check: Appointment[];
  /** The earliest visit still expected whose time still works. */
  next: Appointment | undefined;
}

export function sortDay(visits: readonly Appointment[], now = Date.now()): DeskDay {
  const all = visits.filter((v) => v.state !== "REQUESTED").sort((a, b) => a.startAt.localeCompare(b.startAt));
  const inGroup = (group: DeskGroup) => all.filter((v) => groupOf(v, now) === group);
  const due = inGroup("due");
  return { all, due, here: inGroup("here"), check: inGroup("check"), next: due.find((v) => v.state !== "DISRUPTED") };
}

/** Whole minutes since the start, for someone still expected; 0 before it. */
export const minutesLate = (visit: Appointment, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(visit.startAt)) / 60000));
