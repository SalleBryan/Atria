/**
 * What the hospital asks of its administrator, and in what order (tested in
 * AdminOverview.test.tsx). Each is a fact with someone to help, never a score:
 *
 *   left      a doctor's account stopped while patients are still booked with them
 *   leave     a doctor is away next week with patients already booked
 *   cover     a unit is open next week on a day none of its doctors work
 *   messages  visits still to come whose patient a message did not reach
 *   manager   a unit whose doctors have nobody to set their hours or leave
 *   setup     a unit patients cannot book at yet, and what it lacks
 *   accounts  staff who have not signed in for the first time
 *
 * What takes away a patient's visit comes before what is only unfinished.
 */

import { type Appointment, type AppointmentType, type Clinic, type Clinician, offeredAt } from "../patient/data";
import { CANCELLED_STATES, noonOf } from "./data";
import { sortDay } from "./deskView";

export interface Channel {
  attempted: number;
  delivered: number;
  /** Bounced emails are among these (services/directory/messages.figures). */
  failed: number;
}
export interface Delivery {
  days: { day: string; email: Channel; sms: Channel }[];
  /** Visits still to come whose message failed and nothing else got through, and the last day one did. */
  unreached?: { visits: number; day: string | null };
}
export interface Capacity {
  leave: { clinicianProfileId: string; clinicianName: string; clinicId: string; from: string; to: string; booked: number }[];
  uncovered: { clinicId: string; clinicName: string; dates: string[] }[];
  /** Units with doctors and no manager (ADR 0032). */
  unmanaged?: { clinicId: string; clinicName: string }[];
  /** Clinicians suspended, deleted or given another role, with visits still booked with them. */
  left?: { clinicianProfileId: string; clinicianName: string; clinicId: string; booked: number; firstStartAt: string }[];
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
export type Left = NonNullable<Capacity["left"]>[number];
export type HospitalNeed =
  | { id: "left"; left: Left }
  | { id: "leave"; leave: Leave }
  | { id: "cover"; units: Gap[] }
  | { id: "messages"; count: number; day: string | null }
  | { id: "payments"; count: number }
  | { id: "manager"; units: NonNullable<Capacity["unmanaged"]> }
  | { id: "setup"; units: { unit: Clinic; lacks: Lack[] }[] }
  | { id: "accounts"; count: number };

export function hospitalNeeds({
  capacity,
  unreached,
  directory,
  awaiting,
  payments = 0,
}: {
  capacity: Capacity | null;
  unreached: Delivery["unreached"] | null;
  directory: HospitalDirectory | null;
  awaiting: number;
  payments?: number;
}): HospitalNeed[] {
  const needs: HospitalNeed[] = [
    ...(capacity?.left ?? []).map((left) => ({ id: "left" as const, left })),
    ...(capacity?.leave ?? [])
      .filter((leave) => leave.booked > 0)
      .sort((a, b) => b.booked - a.booked)
      .map((leave) => ({ id: "leave" as const, leave })),
  ];
  if (capacity?.uncovered.length) needs.push({ id: "cover", units: capacity.uncovered });
  if (unreached?.visits) needs.push({ id: "messages", count: unreached.visits, day: unreached.day });
  if (payments) needs.push({ id: "payments", count: payments });
  if (capacity?.unmanaged?.length) needs.push({ id: "manager", units: capacity.unmanaged });
  const unready = (directory?.clinics ?? []).map((unit) => ({ unit, lacks: lacksOf(unit, directory!) })).filter((u) => u.lacks.length);
  if (unready.length) needs.push({ id: "setup", units: unready });
  if (awaiting) needs.push({ id: "accounts", count: awaiting });
  return needs;
}

/** How many messages were sent over the days read, and the share that arrived, both channels together (FR-ADM-01). */
export function deliveredOf(delivery: Delivery | null): { sent: number; share: number } | null {
  const days = delivery?.days ?? [];
  const sent = days.reduce((sum, d) => sum + d.email.attempted + d.sms.attempted, 0);
  const arrived = days.reduce((sum, d) => sum + d.email.delivered + d.sms.delivered, 0);
  return sent ? { sent, share: arrived / sent } : null;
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

/** One unit's day: what is booked there and how far it has got. */
export interface UnitDay {
  unit: Clinic;
  /** When it is open that day; nothing when it is closed. */
  hours: { start: string; end: string } | null;
  booked: number;
  seen: number;
  here: number;
  /** Visits that ended with no arrival recorded (deskView.ts). */
  check: number;
  /** Visits whose time was taken away, still without a new one. */
  moves: number;
}

const SEEN: readonly string[] = ["COMPLETED", "AWAITING_FEEDBACK"];

/** Every unit on one day: the busiest first, then the open ones, then the closed. */
export function unitsOfDay(visits: readonly Appointment[], clinics: readonly Clinic[], date: string, at = Date.now()): UnitDay[] {
  // Opening hours count the week from Monday.
  const weekday = String((noonOf(date).getUTCDay() + 6) % 7);
  return clinics
    .map((unit) => {
      const day = sortDay(
        visits.filter((v) => v.clinicId === unit.clinicId),
        at,
      );
      return {
        unit,
        hours: unit.openingHours?.[weekday] ?? null,
        booked: day.all.filter((v) => !CANCELLED_STATES.includes(v.state)).length,
        seen: day.all.filter((v) => SEEN.includes(v.state)).length,
        here: day.here.length,
        check: day.check.length,
        moves: day.due.filter((v) => v.state === "DISRUPTED").length,
      };
    })
    .sort((a, b) => b.booked - a.booked || Number(Boolean(b.hours)) - Number(Boolean(a.hours)) || a.unit.name.localeCompare(b.unit.name));
}
