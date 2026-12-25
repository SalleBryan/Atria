/**
 * The outpatient queue's sessions, as Find care and See a doctor both read
 * them: which unit runs the queue, what is published for the next two weeks,
 * and where the next free place is. The API leaves out a session that is
 * closed or whose hours are over, so nothing here works that out again.
 */

import { useCallback, useEffect, useState } from "react";

import { api } from "../api/client";
import { useOnReconnect } from "../api/network";
import { type AppointmentType, type Clinic, clock, offeredAt } from "./data";

export interface Session {
  sessionId: string;
  clinicId: string;
  sessionDate: string;
  startTime: string;
  endTime: string;
  capacity: number;
  issuedTickets: number;
  remaining: number;
  partOfDay: "MORNING" | "AFTERNOON" | "EVENING";
  status: string;
}

export const PART = { MORNING: "Morning", AFTERNOON: "Afternoon", EVENING: "Evening" } as const;

export interface QueueUnit {
  unit: Clinic;
  type: AppointmentType;
}

/**
 * Every unit that gives a general consultation, and the consultation it gives.
 * A type with no units named is offered at all of them, so this says who may
 * run a queue; the sessions say who does.
 */
export function queueUnits(data: { clinics: Clinic[]; types: AppointmentType[] } | undefined): QueueUnit[] {
  return (data?.clinics ?? []).flatMap((unit) => {
    const type = data?.types.find((t) => t.serviceLine === "GENERAL" && offeredAt(t, unit.clinicId));
    return type ? [{ unit, type }] : [];
  });
}

/** The units that have published sessions, in the hospital's order. */
export function openUnits(units: readonly QueueUnit[], sessions: readonly Session[]): QueueUnit[] {
  return units.filter(({ unit }) => sessions.some((s) => s.clinicId === unit.clinicId));
}

/** The units' sessions. They stay on screen through a failed refresh; `failed` says the last read did not work. */
export function useQueueSessions(units: readonly QueueUnit[]) {
  const ids = units.map(({ unit }) => unit.clinicId).join("|");
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const refresh = useCallback(() => setAgain((n) => n + 1), []);
  // The sessions are read again when the connection returns.
  useOnReconnect(refresh);

  useEffect(() => {
    if (!ids) return;
    let live = true;
    setFailed(false);
    void Promise.allSettled(
      ids.split("|").map((id) =>
        api<{ sessions: Session[] }>(`/clinics/${encodeURIComponent(id)}/sessions`).then((found) =>
          // Which unit each one is at, whatever an older API leaves out.
          found.sessions.map((s) => ({ ...s, clinicId: id })),
        ),
      ),
    ).then((reads) => {
      if (!live) return;
      const found = reads.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      // One unit that cannot be read does not hide the others.
      if (found.length) setSessions(found.flat());
      setFailed(found.length < reads.length);
    });
    return () => {
      live = false;
    };
  }, [ids, again]);

  return { sessions, failed, refresh };
}

/** The soonest session with a place left. */
export function nextPlaces(sessions: readonly Session[]): Session | undefined {
  const at = (s: Session) => `${s.sessionDate}T${s.startTime}`;
  return sessions.filter((s) => s.remaining > 0).sort((a, b) => at(a).localeCompare(at(b)))[0];
}

/** "today", "tomorrow" or "Wed 23 Dec", with the part of the day after it. */
export function sessionWhen(session: Pick<Session, "sessionDate" | "partOfDay">, now = new Date()): string {
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const day =
    session.sessionDate === clock.isoDate(now)
      ? "today"
      : session.sessionDate === clock.isoDate(tomorrow)
        ? "tomorrow"
        : clock.day(`${session.sessionDate}T12:00:00Z`);
  return `${day}, ${PART[session.partOfDay].toLowerCase()}`;
}
