/**
 * What a doctor's day is about, from the state of each visit.
 *
 * One patient at a time, the first of these that exists:
 *   with    in consultation: the visit to finish
 *   ready   arrived: the earliest booked of those waiting
 *   next    nobody here yet: the next one expected whose time still works
 *
 * "To see" is everyone not finished and not in question; "seen" is attended.
 * Visits that ended with no arrival recorded are asked about, as at the desk.
 */

import type { Appointment } from "../patient/data";
import { sortDay } from "./deskView";

export type Stage = "with" | "ready" | "next";

export interface DoctorDayView {
  all: Appointment[];
  see: Appointment[];
  seen: Appointment[];
  check: Appointment[];
  now: { visit: Appointment; stage: Stage } | undefined;
}

const SEEN: readonly string[] = ["COMPLETED", "AWAITING_FEEDBACK"];

export function doctorDay(visits: readonly Appointment[], at = Date.now()): DoctorDayView {
  const day = sortDay(visits, at);
  const inRoom = day.here.find((v) => v.state === "IN_CONSULTATION");
  const ready = day.here.find((v) => v.state === "ARRIVED");
  const now: DoctorDayView["now"] = inRoom
    ? { visit: inRoom, stage: "with" }
    : ready
      ? { visit: ready, stage: "ready" }
      : day.next && { visit: day.next, stage: "next" };
  const open = new Set([...day.here, ...day.due]);
  return {
    all: day.all,
    see: day.all.filter((v) => open.has(v)),
    seen: day.all.filter((v) => SEEN.includes(v.state)),
    check: day.check,
    now,
  };
}
