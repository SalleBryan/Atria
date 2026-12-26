/**
 * What a report covers and what it says (tested in reportView.test.ts):
 * the days of a period, how its visits ended, and what the queue measured.
 * Figures only: a difference is shown, never a reason for it.
 */

import type { QueueFigures, ReportComparison } from "../utils/reportExport";

export type Span = "day" | "week" | "month" | "year";
export const SPANS: readonly Span[] = ["day", "week", "month", "year"];
export const spanOf = (value: string | null): Span => SPANS.find((s) => s === value) ?? "week";

export interface Rate {
  booked: number;
  attended: number;
  noShow: number;
  attendance: number | null;
}

export interface Counts {
  booked: number;
  attended: number;
  noShow: number;
  cancelled: number;
  lateCancelled: number;
}

export interface Report extends Counts {
  comparison?: ReportComparison;
  queue?: QueueFigures | null;
  /** Only on one unit's report. */
  clinicName?: string | null;
  attendance?: number | null;
  /** The hospital's first day of use, as far back as a report goes (FR-MSR-01). */
  firstDay: string | null;
  byChannel?: (Rate & { channel: string })[];
  byBookedBy?: (Rate & { bookedBy: string })[];
  byReminder?: (Rate & { reminder: string })[];
  ledger?: {
    entries: number;
    currency: string;
    byEntitlement: { entitlement: string; entries: number; amountMinor: number }[];
    byBand: { practice: string; entries: number; amountMinor: number }[];
  };
  /** Only on the whole hospital's report. */
  units?: (Counts & { clinicId: string; clinicName: string | null; attendance?: number | null })[];
}

const noon = (date: string) => new Date(`${date}T12:00:00Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The first day of the day, week, month or year holding this date. */
export function startOf(date: string, span: Span): string {
  const d = noon(date);
  if (span === "week") d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (span === "month") d.setUTCDate(1);
  if (span === "year") d.setUTCMonth(0, 1);
  return iso(d);
}

/** The first day of the period this many before or after. */
export function stepped(date: string, span: Span, by: number): string {
  const d = noon(startOf(date, span));
  if (span === "day" || span === "week") d.setUTCDate(d.getUTCDate() + by * (span === "week" ? 7 : 1));
  if (span === "month") d.setUTCMonth(d.getUTCMonth() + by);
  if (span === "year") d.setUTCFullYear(d.getUTCFullYear() + by);
  return iso(d);
}

/** Whether a period is the one we are in, the one before it, or an older one. */
export function whichPeriod(date: string, span: Span, now: string): "now" | "last" | "older" {
  const start = startOf(date, span);
  if (start === startOf(now, span)) return "now";
  return start === stepped(now, span, -1) ? "last" : "older";
}

/** Pidgin has no dates of its own in Intl; it reads the English ones. */
export const intlOf = (lng: string) => (lng === "fr" ? "fr-FR" : "en-GB");

/** The period in words. `to` joins the two ends of a week in the language asked for. */
export function periodText(date: string, span: Span, lng: string, to: string): string {
  const format = (d: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intlOf(lng), { ...options, timeZone: "UTC" }).format(d);
  const start = noon(startOf(date, span));
  if (span === "day") return format(start, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (span === "month") return format(start, { month: "long", year: "numeric" });
  if (span === "year") return String(start.getUTCFullYear());
  const end = noon(iso(start));
  end.setUTCDate(end.getUTCDate() + 6);
  const day = { day: "numeric", month: "long" } as const;
  return `${format(start, day)} ${to} ${format(end, day)}`;
}

export function reportPath(clinicId: string | null, span: Span, date: string, compare: boolean): string {
  const start = startOf(date, span);
  const period = span === "week" ? `week=${start}` : `date=${start}&granularity=${span}`;
  const before = compare ? `&before=${stepped(start, span, -1)}` : "";
  return `${clinicId ? `/clinics/${encodeURIComponent(clinicId)}/report` : "/reports"}?${period}${before}`;
}

export type Ending = "attended" | "cancelled" | "lateCancelled" | "noShow" | "open";

/** How the visits ended, in the order they are drawn: amber always parts green from red. */
export function endings(f: Counts): { id: Ending; value: number }[] {
  return [
    { id: "attended", value: f.attended },
    { id: "cancelled", value: f.cancelled },
    { id: "lateCancelled", value: f.lateCancelled },
    { id: "noShow", value: f.noShow },
    { id: "open", value: Math.max(0, f.booked - f.attended - f.noShow - f.cancelled - f.lateCancelled) },
  ];
}

export type Fact = { id: string } & ({ count: number } | { minutes: number | null });

/** What the queue measured, in the order the files list it (utils/reportExport.queueRows). */
export function queueFacts(q: QueueFigures): Fact[] {
  return [
    { id: "tickets", count: q.tickets },
    { id: "seen", count: q.seen },
    { id: "wait", minutes: q.medianWaitMinutes },
    { id: "consultation", minutes: q.medianConsultationMinutes },
    { id: "breach", minutes: q.medianBreachMinutes },
    { id: "longestBreach", minutes: q.longestBreachMinutes },
    { id: "idle", minutes: q.doctorIdleWhileWaitingMinutes },
    { id: "bypassed", count: q.bypassed },
    { id: "urgent", count: q.urgent },
    { id: "late", count: q.late },
  ];
}

/** Of those who arrived in their window, how many were seen in it; nothing when nobody did. */
export function keptWindow(q: QueueFigures): { kept: number; of: number } | null {
  return q.arrivedInWindow > 0 ? { kept: q.arrivedInWindow - q.promiseBreached, of: q.arrivedInWindow } : null;
}
