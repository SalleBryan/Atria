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

/** The unit that runs the general consultation queue, and the consultation it gives. */
export function queueUnit(data: { clinics: Clinic[]; types: AppointmentType[] } | undefined) {
  for (const unit of data?.clinics ?? []) {
    const type = data?.types.find((t) => t.serviceLine === "GENERAL" && offeredAt(t, unit.clinicId));
    if (type) return { unit, type };
  }
  return undefined;
}

/** A unit's sessions. They stay on screen through a failed refresh; `failed` says the last read did not work. */
export function useQueueSessions(clinicId: string | undefined) {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const refresh = useCallback(() => setAgain((n) => n + 1), []);
  // The sessions are read again when the connection returns.
  useOnReconnect(refresh);

  useEffect(() => {
    if (!clinicId) return;
    let live = true;
    setFailed(false);
    api<{ sessions: Session[] }>(`/clinics/${encodeURIComponent(clinicId)}/sessions`)
      .then((found) => live && setSessions(found.sessions))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [clinicId, again]);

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
