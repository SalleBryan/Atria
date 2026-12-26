/**
 * What Home may truthfully say about seeing a doctor today (FR-BKG-09).
 *
 * The sessions are the ones the queue page itself offers, so Home never
 * promises a place the next screen does not have. Times are the hospital's
 * wall clock, as the sessions carry them.
 */

import { type Appointment, clock } from "./data";
import type { Session } from "./queueSessions";

/** What Home reads of a session. */
export type QueueSession = Pick<Session, "sessionId" | "clinicId" | "sessionDate" | "startTime" | "endTime" | "remaining" | "partOfDay">;

export type QueueOffer =
  /** A place can be taken today. `started` when the session is already running. */
  | { kind: "today"; session: QueueSession; started: boolean }
  /** Nothing left today; the next session with a place. `full` when today still has sessions but no places. */
  | { kind: "later"; session: QueueSession; full: boolean }
  /** Sessions are published, and every one of them is full. */
  | { kind: "full" }
  /** Nothing is published. */
  | { kind: "none" };

const over = (s: QueueSession, now: Date) => `${s.sessionDate}T${s.endTime}` <= `${clock.isoDate(now)}T${clock.time(now)}`;

export function queueOffer(sessions: readonly QueueSession[], now = new Date()): QueueOffer {
  const today = clock.isoDate(now);
  // The list may have been read a while ago, so a session that has ended since is dropped here too.
  const ahead = sessions
    .filter((s) => !over(s, now))
    .sort((a, b) => `${a.sessionDate}${a.startTime}`.localeCompare(`${b.sessionDate}${b.startTime}`));
  if (!ahead.length) return { kind: "none" };
  const session = ahead.find((s) => s.remaining > 0);
  if (!session) return { kind: "full" };
  if (session.sessionDate === today) return { kind: "today", session, started: session.startTime <= clock.time(now) };
  return { kind: "later", session, full: ahead.some((s) => s.sessionDate === today) };
}

/** States in which a ticket still holds its place. */
const HOLDING = ["BOOKED", "CONFIRMED", "ARRIVED", "IN_CONSULTATION"];

/**
 * The place this patient already holds today, if any: a second one in the
 * same session is refused, so Home opens the ticket instead. A ticket whose
 * window and session are both over no longer counts.
 */
export function placeToday(
  appointments: readonly Appointment[],
  sessions: readonly QueueSession[],
  now = new Date(),
): Appointment | undefined {
  const today = clock.isoDate(now);
  return appointments
    .filter((a) => a.sessionId && HOLDING.includes(a.state) && clock.isoDate(a.startAt) === today)
    .filter((a) => new Date(a.endAt) > now || sessions.some((s) => s.sessionId === a.sessionId && !over(s, now)))
    .sort((a, b) => a.startAt.localeCompare(b.startAt))[0];
}

/** When the soonest of today's sessions ends, so what is shown can be worked out again then. */
export function msToNextEnd(sessions: readonly QueueSession[], now = new Date()): number | undefined {
  const today = clock.isoDate(now);
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const left = sessions.filter((s) => s.sessionDate === today && !over(s, now)).map((s) => minutes(s.endTime) - minutes(clock.time(now)));
  return left.length ? Math.min(...left) * 60000 : undefined;
}
