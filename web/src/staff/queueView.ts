/**
 * What the outpatient queue says, worked out from what the server sends.
 *
 * The server decides who is called (core/queue.py::next_call, ADR 0022); this
 * only puts its decision into the one thing to do next, and sorts the places
 * into the groups the page shows. It never decides an order of its own.
 */

import type { Appointment } from "../patient/data";
import type { QueuePolicy } from "./QueueRules";

export interface Session {
  sessionId: string;
  clinicId: string;
  sessionDate: string;
  startTime: string;
  endTime: string;
  rosteredClinicianCount: number;
  expectedThroughputPerHour: string;
  actualThroughputPerHour: string | null;
  capacity: number;
  issuedTickets: number;
  /** Places held now: those given out, less those given back. */
  taken: number;
  remaining: number;
  partOfDay: "MORNING" | "AFTERNOON" | "EVENING";
  status: "OPEN" | "RUNNING" | "CLOSED";
  /** Closed, or past its hours with nobody left in the room. The server's word, in a unit's list. */
  over?: boolean;
}

/**
 * The session the desk opens on: the first of the day that is not over. When
 * all are, the last that nobody has closed yet, or the day's first.
 */
export function sessionNow(todays: Session[]): Session | undefined {
  return todays.find((s) => !(s.over ?? s.status === "CLOSED")) ?? todays.findLast((s) => s.status !== "CLOSED") ?? todays[0];
}

/** The fee a place will be asked for at the hospital, in whole currency units. Null when the visit has no fee band. */
export interface DeskFee {
  amountMinor: number;
  currency: string;
}

/** An early-call invitation on a ticket (ADR 0022 R4). Replying moves nobody. */
export interface EarlyCallInvite {
  status: "open" | "accepted" | "declined" | "expired";
  sentAt: string;
  expiresAt: string;
  answer: "YES" | "NO" | null;
  eta: string | null;
}

/** One place in the queue, with what the desk needs to see about it (ADR 0022). */
export type Ticket = Appointment & {
  fee?: DeskFee | null;
  due?: boolean;
  late?: boolean;
  bypassCount?: number;
  urgent?: boolean;
  invite?: EarlyCallInvite | null;
};

/** What the desk may do about invitations now. */
interface InviteOutlook {
  mode: "desk" | "auto";
  fanout: number;
  openMinutes: number;
  open: number;
  eligible: string[];
}

/** What calling the next patient would do now, so the desk sees the cost first. */
interface CallPreview {
  candidate: string | null;
  bypassed: { appointmentId: string; position: number; windowEnd: string | null }[];
  /** `running` once a free doctor is being kept waiting; until then no minutes are counted. */
  hold: { appointmentId: string; position: number; until: string; running: boolean } | null;
  expectedConsultMinutes: number;
  wouldBreachWindow: boolean;
}

export interface LiveQueue extends Session {
  appointments: Ticket[];
  callPreview?: CallPreview;
  /** The number to ring for the patient the doctor is held for. */
  heldPhone?: string | null;
  /** The fee a walk-in will be asked for, from the unit's general consultation. */
  walkInFee?: DeskFee | null;
  policy?: QueuePolicy;
  invites?: InviteOutlook;
  patients: Record<string, { givenName: string | null; familyName: string | null }>;
  plannedPerHour: number;
  actualPerHour: number | null;
}

export type Group = "waiting" | "here" | "with" | "done";

export function groupOf(ticket: Pick<Ticket, "state">): Group {
  if (["BOOKED", "CONFIRMED", "RESCHEDULED"].includes(ticket.state)) return "waiting";
  if (ticket.state === "ARRIVED") return "here";
  return ticket.state === "IN_CONSULTATION" ? "with" : "done";
}

const place = (ticket: Pick<Ticket, "position">) => ticket.position ?? Number.MAX_SAFE_INTEGER;

/** The places by group, each in the order they were taken. "line" is everyone still to be called. */
export function sortQueue(tickets: Ticket[]) {
  const all = [...tickets].sort((a, b) => place(a) - place(b));
  const of = (...groups: Group[]) => all.filter((t) => groups.includes(groupOf(t)));
  return { all, line: of("here", "waiting"), here: of("here"), waiting: of("waiting"), with: of("with"), done: of("done") };
}

/** Seen, and everyone who has not cancelled or stayed away: what the session's bar is drawn from. */
export function progressOf(tickets: Ticket[]) {
  const { here, waiting, with: inside, done } = sortQueue(tickets);
  const seen = done.filter((t) => ["COMPLETED", "AWAITING_FEEDBACK"].includes(t.state)).length;
  return {
    seen,
    with: inside.length,
    here: here.length,
    waiting: waiting.length,
    total: seen + inside.length + here.length + waiting.length,
  };
}

/** The one thing to do next. */
export type Next =
  /** Someone is here and a free doctor takes them now. `passes` are booked patients this goes ahead of. */
  | { kind: "call"; ticket: Ticket; passes: CallPreview["bypassed"]; minutes: number | null; breach: boolean }
  /** The doctor waits for a booked patient who has been passed over already. */
  | { kind: "held"; appointmentId: string; position: number; until: string; running: boolean; canCall: boolean }
  /** Nobody is here; this is the first of those expected. */
  | { kind: "absent"; ticket: Ticket }
  | { kind: "finished" }
  | { kind: "nobody" };

export function nextOf(queue: Pick<LiveQueue, "appointments" | "callPreview">): Next {
  const { here, waiting, all } = sortQueue(queue.appointments);
  const preview = queue.callPreview;
  if (preview?.hold) return { kind: "held", ...preview.hold, canCall: here.length > 0 };
  const first = here[0];
  if (first)
    return {
      kind: "call",
      ticket: here.find((t) => t.appointmentId === preview?.candidate) ?? first,
      passes: preview?.bypassed ?? [],
      minutes: preview?.expectedConsultMinutes ?? null,
      breach: preview?.wouldBreachWindow ?? false,
    };
  if (waiting[0]) return { kind: "absent", ticket: waiting[0] };
  return { kind: all.length ? "finished" : "nobody" };
}

/** Whole minutes left of a hold, never below none. */
export const minutesLeft = (until: string, now: number) => Math.max(0, Math.ceil((Date.parse(until) - now) / 60_000));

/** What a card says about a place beside its times, in the order it matters. */
export type Mark = { key: "urgent" | "late" | "absent" | "passed" | "open" | "accepted" | "declined" | "expired"; tone: string };
export function marksOf(ticket: Ticket): Mark[] {
  const group = groupOf(ticket);
  const marks: (Mark | false)[] = [
    !!ticket.urgent && { key: "urgent", tone: "cancelled" },
    !!ticket.late && { key: "late", tone: "awaiting" },
    !!ticket.due && !ticket.late && group === "waiting" && { key: "absent", tone: "awaiting" },
    !!ticket.bypassCount && { key: "passed", tone: "neutral" },
    !!ticket.invite &&
      group === "waiting" && {
        key: ticket.invite.status,
        tone: { open: "booked", accepted: "confirmed", declined: "neutral", expired: "neutral" }[ticket.invite.status],
      },
  ];
  return marks.filter((m): m is Mark => m !== false);
}

/** Patients an hour, to one decimal: the API keeps two. */
export const perHour = (value: number | string) => String(Math.round(Number(value) * 10) / 10);

/** The sessions of the fortnight, a day at a time. */
export function byDay(sessions: Session[]): [string, Session[]][] {
  const days = new Map<string, Session[]>();
  for (const s of [...sessions].sort((a, b) => `${a.sessionDate}${a.startTime}`.localeCompare(`${b.sessionDate}${b.startTime}`)))
    days.set(s.sessionDate, [...(days.get(s.sessionDate) ?? []), s]);
  return [...days];
}
