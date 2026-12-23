/**
 * Which visits wait for the patient to answer, and what each one asks.
 *
 * Two do (generated/lifecycle.ts). A disrupted visit has lost its time, so the
 * patient chooses another; one whose type only staff may book cannot be moved
 * by the patient (core/booking.require_bookable), so they are sent to the unit
 * instead. A procedure the unit has placed is booked at a time the patient has
 * not agreed to yet, so they confirm it.
 */

import type { Appointment, AppointmentType } from "./data";

export type Ask = "new-time" | "call-unit" | "confirm-time";

/** Whether the patient may choose this visit's time themselves. */
export const choosesOwnTime = (type: Pick<AppointmentType, "bookableBy"> | undefined): boolean => type?.bookableBy !== "STAFF";

export function askOf(appointment: Appointment, type: AppointmentType | undefined, now = Date.now()): Ask | null {
  if (appointment.sessionId) return null;
  // Kept until the day closes, also once the old time has passed: a new one can still be chosen.
  if (appointment.state === "DISRUPTED") return choosesOwnTime(type) ? "new-time" : "call-unit";
  if (appointment.state === "BOOKED" && type?.serviceLine === "PROCEDURE" && Date.parse(appointment.startAt) > now) return "confirm-time";
  return null;
}
