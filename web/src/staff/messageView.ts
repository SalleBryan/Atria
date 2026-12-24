/**
 * What the Messages page says about a day, a period and a month (tested in
 * Messages.test.tsx). Every figure is a count of the message log.
 *
 *   sent       left Atria: still unanswered, delivered or failed
 *   failed     did not reach the patient. A bounced email is one of these
 *              already (hospitalView.ts), so the two are never added
 *   waiting    sent, and the carrier has not said what became of it
 *   cancelled  held back by Atria, so it never left
 *
 * A day is called complete only when every message is known to have arrived.
 */

import type { Channel } from "./hospitalView";

export const STATES = ["FAILED", "DELIVERED", "SENT", "CANCELLED"] as const;
export type MessageState = (typeof STATES)[number];

export interface LoggedMessage {
  messageLogId: string;
  appointmentId: string;
  /** The unit it went out for; named when every unit is listed. */
  clinicId?: string | null;
  clinicName?: string | null;
  kind: string;
  channel: "EMAIL" | "SMS";
  recipient: string | null;
  deliveryState: MessageState;
  feedback: "BOUNCE" | "COMPLAINT" | null;
  failureReason: string | null;
  settledAt: string;
  person: { name: string | null; phoneE164: string | null };
  visit: { startAt: string | null; state: string | null; patientProfileId: string | null } | null;
}

export type Counts = Record<MessageState, number>;

export function countsOf(messages: readonly Pick<LoggedMessage, "deliveryState">[]): Counts {
  const counts: Counts = { FAILED: 0, DELIVERED: 0, SENT: 0, CANCELLED: 0 };
  for (const m of messages) counts[m.deliveryState] = (counts[m.deliveryState] ?? 0) + 1;
  return counts;
}

export type DayVerdict = "failed" | "waiting" | "arrived" | "none";

export function verdictOf(counts: Counts): DayVerdict {
  if (counts.FAILED) return "failed";
  if (counts.SENT) return "waiting";
  return counts.DELIVERED ? "arrived" : "none";
}

/** The messages by kind, the most sent first, each with what became of them. */
export function kindsOf(messages: readonly LoggedMessage[]): { id: string; counts: Counts; total: number }[] {
  const kinds = new Map<string, LoggedMessage[]>();
  for (const m of messages) kinds.set(m.kind, [...(kinds.get(m.kind) ?? []), m]);
  return [...kinds]
    .map(([id, list]) => ({ id, counts: countsOf(list), total: list.length }))
    .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
}

export interface Usage {
  month: string;
  from: string;
  to: string;
  messages: number;
  lines: { clinicId: string; kind: string; channel: string; state: string; count: number }[];
}

/** A month's lines added up one way, the largest first, each with what became of them. */
export function usageBy(lines: Usage["lines"], key: "clinicId" | "kind" | "channel"): { id: string; counts: Counts; total: number }[] {
  const rows = new Map<string, { counts: Counts; total: number }>();
  for (const line of lines) {
    const row = rows.get(line[key]) ?? { counts: countsOf([]), total: 0 };
    row.counts[line.state as MessageState] = (row.counts[line.state as MessageState] ?? 0) + line.count;
    row.total += line.count;
    rows.set(line[key], row);
  }
  return [...rows].map(([id, row]) => ({ id, ...row })).sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
}

/** Both channels of a period together. */
export function totalsOf({ email, sms }: { email: Channel; sms: Channel }) {
  const sent = email.attempted + sms.attempted;
  const delivered = email.delivered + sms.delivered;
  return { sent, delivered, failed: email.failed + sms.failed };
}
