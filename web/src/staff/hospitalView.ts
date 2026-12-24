/**
 * What the hospital asks of its administrator, and in what order (tested in
 * AdminOverview.test.tsx). Each is a fact with someone to help, never a score:
 *
 *   leave     a doctor is away next week with patients already booked
 *   cover     a unit is open next week on a day none of its doctors work
 *   messages  messages that failed today, so the patient may not know
 *   setup     a unit patients cannot book at yet, and what it lacks
 *   accounts  staff who have not signed in for the first time
 *
 * What takes away a patient's visit comes before what is only unfinished.
 */

import { type AppointmentType, type Clinic, type Clinician, offeredAt } from "../patient/data";

export interface Channel {
  attempted: number;
  delivered: number;
  /** Bounced emails are among these (services/directory/messages.figures). */
  failed: number;
}
export interface Delivery {
  days: { day: string; email: Channel; sms: Channel }[];
}
export interface Capacity {
  leave: { clinicianProfileId: string; clinicianName: string; clinicId: string; from: string; to: string; booked: number }[];
  uncovered: { clinicId: string; clinicName: string; dates: string[] }[];
}
export interface UnitFigures {
  clinicId: string;
  booked: number;
  attended: number;
  noShow: number;
  cancelled: number;
  lateCancelled: number;
}
export interface HospitalReport extends Omit<UnitFigures, "clinicId"> {
  units?: UnitFigures[];
}
export interface HospitalDirectory {
  clinics: Clinic[];
  clinicians: Clinician[];
  types: AppointmentType[];
}

/** What a unit must have before a patient can book there, in the order it is set up. */
export type Lack = "details" | "types" | "fees" | "doctors";

export function lacksOf(unit: Clinic, { clinicians, types }: Omit<HospitalDirectory, "clinics">): Lack[] {
  const offered = types.filter((type) => offeredAt(type, unit.clinicId));
  const lacks: Lack[] = [];
  if (!unit.address || !unit.phone || !Object.keys(unit.openingHours ?? {}).length) lacks.push("details");
  if (!offered.length) lacks.push("types");
  if (!offered.length || offered.some((type) => type.feeAmountMinor == null)) lacks.push("fees");
  if (!clinicians.some((c) => c.clinicId === unit.clinicId)) lacks.push("doctors");
  return lacks;
}

export type Leave = Capacity["leave"][number];
export type Gap = Capacity["uncovered"][number];
export type HospitalNeed =
  | { id: "leave"; leave: Leave }
  | { id: "cover"; units: Gap[] }
  | { id: "messages"; count: number }
  | { id: "setup"; units: { unit: Clinic; lacks: Lack[] }[] }
  | { id: "accounts"; count: number };

export function hospitalNeeds({
  capacity,
  failedToday,
  directory,
  awaiting,
}: {
  capacity: Capacity | null;
  failedToday: number;
  directory: HospitalDirectory | null;
  awaiting: number;
}): HospitalNeed[] {
  const needs: HospitalNeed[] = (capacity?.leave ?? [])
    .filter((leave) => leave.booked > 0)
    .sort((a, b) => b.booked - a.booked)
    .map((leave) => ({ id: "leave", leave }));
  if (capacity?.uncovered.length) needs.push({ id: "cover", units: capacity.uncovered });
  if (failedToday) needs.push({ id: "messages", count: failedToday });
  const unready = (directory?.clinics ?? []).map((unit) => ({ unit, lacks: lacksOf(unit, directory!) })).filter((u) => u.lacks.length);
  if (unready.length) needs.push({ id: "setup", units: unready });
  if (awaiting) needs.push({ id: "accounts", count: awaiting });
  return needs;
}

/** Messages sent and failed from one day on, both channels together. */
export function messagesSince(delivery: Delivery | null, from: string): { sent: number; failed: number } {
  return (delivery?.days ?? [])
    .filter((d) => d.day >= from)
    .reduce(
      (sum, d) => ({
        sent: sum.sent + d.email.attempted + d.sms.attempted,
        failed: sum.failed + d.email.failed + d.sms.failed,
      }),
      { sent: 0, failed: 0 },
    );
}

/** How the visits booked in a period ended; what is left is still to come, or was never closed. */
export function endingsOf(f: Omit<UnitFigures, "clinicId">) {
  const cancelled = f.cancelled + f.lateCancelled;
  return { attended: f.attended, cancelled, noShow: f.noShow, open: Math.max(0, f.booked - f.attended - f.noShow - cancelled) };
}

/** Each day's messages, both channels together. Some carriers never confirm: those are only sent. */
export function messageDays(delivery: Delivery) {
  return delivery.days.map(({ day, email, sms }) => {
    const sent = email.attempted + sms.attempted;
    const delivered = email.delivered + sms.delivered;
    const failed = email.failed + sms.failed;
    return { day, sent, delivered, failed, waiting: Math.max(0, sent - delivered - failed) };
  });
}

/** The top of an axis: the first round number with a round half (2, 4... 10, 12, 16, 20...) that holds the highest value. */
export function tickOf(highest: number): number {
  for (let unit = 1; ; unit *= 10) {
    const found = [2, 4, 6, 8, 10, 12, 16].map((step) => step * unit).find((tick) => tick >= highest);
    if (found) return found;
  }
}
