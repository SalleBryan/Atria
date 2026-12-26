/**
 * What happened to a visit, step by step, from the API's record of it
 * (GET /appointments/{id} history, APPOINTMENT_EVENT).
 *
 * The timeline used to be read back from the state a visit is in now, so a
 * move or a rebooking never showed, "New time needed" vanished once the
 * patient chose again, and a cancellation had no time (audit 2026-10-05).
 * Each step now says what happened, when, and who did it: to a patient, "you"
 * or the role; to staff, the role and the reason given.
 *
 * Until the history arrives, and for a visit recorded before events were
 * kept, the steps the screen worked out before are shown instead, so the
 * card is never empty. Whatever is still to come (the reminder) follows.
 *
 * Reminders come from the message log on the same read: once one is on
 * record the timeline says what happened to it (sent, delivered, failed, not
 * sent) in place of the screen's own "scheduled for" line.
 */

import type { TFunction } from "i18next";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { plainReason } from "../utils/messageReason";
import { Alert, Bell, Calendar, CheckMark, Clipboard, Close, Pin, Repeat, Stethoscope, User } from "./icons";
import { reasonKey } from "./visitReasons";

export interface VisitEvent {
  appointmentEventId: string;
  kind: string;
  toState: string | null;
  actorRole: string | null;
  byYou: boolean;
  occurredAt: string;
  previousStartAt: string | null;
  rescheduledBy: string | null;
  reason: string | null;
}

export interface VisitReminder {
  channel: string;
  deliveryState: string;
  sentAt: string;
  settledAt: string | null;
  feedback: string | null;
  failureReason?: string | null;
}

type Audience = "patient" | "staff";

const REMINDER_TONE: Record<string, string> = {
  SCHEDULED: "dot-amber-tint",
  SENT: "dot-done",
  DELIVERED: "dot-done",
  FAILED: "dot-red",
  CANCELLED: "dot-amber-tint",
};

function ReminderStep({ reminder, audience }: { reminder: VisitReminder; audience: Audience }) {
  const { t, i18n } = useTranslation("visitPage");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const state = reminder.deliveryState in REMINDER_TONE ? reminder.deliveryState : "SENT";
  const at = reminder.settledAt ?? reminder.sentAt;
  const why =
    audience === "staff" && (reminder.deliveryState === "FAILED" || reminder.deliveryState === "CANCELLED")
      ? reminder.feedback === "BOUNCE"
        ? t("message.bounced")
        : plainReason(reminder.failureReason ?? null, reminder.channel)
      : null;
  return (
    <li>
      <span className={`timeline-dot ${REMINDER_TONE[state]}`}>{state === "FAILED" ? <Close size={11} /> : <Bell size={11} />}</span>
      <span>
        <span className="timeline-title">
          {t(reminder.channel === "SMS" ? "message.SMS" : "message.EMAIL", { state: t(`message.${state}`) })}
        </span>
        <span className="timeline-sub">
          {dayShort(at, lng)}, {clock.time(at)}
          {why ? ` · ${why}` : ""}
        </span>
      </span>
    </li>
  );
}

const STAFF_ROLES = ["RECEPTIONIST", "CLINICIAN", "CLINIC_MANAGER", "TENANT_ADMIN"];

function who(event: VisitEvent, audience: Audience, t: TFunction<"visitPage">): string {
  if (event.byYou) return t("history.who.you");
  if (event.actorRole && STAFF_ROLES.includes(event.actorRole)) return t(`history.who.${event.actorRole}`);
  return audience === "patient" ? "" : t("history.who.patient");
}

/** One step, in the words and colours of the timeline the screens already use. */
function step(
  event: VisitEvent,
  audience: Audience,
  t: TFunction<"visitPage">,
  lng: string,
): { title: string; tone: string; icon: ReactNode } {
  const by = who(event, audience, t);
  const withWho = (what: string) => (by ? t("history.by", { what, who: by }) : what);
  switch (event.kind) {
    case "BOOKED":
      return { title: withWho(t("history.BOOKED")), tone: "dot-done", icon: <CheckMark size={11} /> };
    case "REQUESTED":
      return { title: withWho(t("history.REQUESTED")), tone: "dot-done", icon: <Clipboard size={11} /> };
    case "PLACED":
      return { title: withWho(t("history.PLACED")), tone: "dot-blue-tint", icon: <Calendar size={11} /> };
    case "CONFIRMED":
      return { title: withWho(t("history.CONFIRMED")), tone: "dot-blue-tint", icon: <CheckMark size={11} /> };
    case "RESCHEDULED":
      return {
        title: withWho(
          event.previousStartAt
            ? t("history.movedFrom", { at: `${dayShort(event.previousStartAt, lng)}, ${clock.time(event.previousStartAt)}` })
            : t("history.RESCHEDULED"),
        ),
        tone: "dot-blue-tint",
        icon: <Repeat size={11} />,
      };
    case "DISRUPTED":
      return { title: t("history.DISRUPTED"), tone: "dot-amber-tint", icon: <Alert size={11} /> };
    case "CANCELLED":
      return {
        title: event.toState === "CLINIC_CANCELLED" ? t("history.hospitalCancelled") : withWho(t("history.CANCELLED")),
        tone: "dot-red",
        icon: <Close size={11} />,
      };
    case "DECLINED":
      return { title: t("history.DECLINED"), tone: "dot-red", icon: <Close size={11} /> };
    case "ARRIVED":
      return { title: t("history.ARRIVED"), tone: "dot-blue-tint", icon: <Pin size={11} /> };
    case "CONSULTATION_STARTED":
      return { title: t("history.CONSULTATION_STARTED"), tone: "dot-blue-tint", icon: <Stethoscope size={11} /> };
    case "COMPLETED":
      return { title: t("history.COMPLETED"), tone: "dot-done", icon: <CheckMark size={11} /> };
    case "NO_SHOW":
      return {
        title: t(event.actorRole === "SYSTEM" ? "history.closed" : "history.NO_SHOW"),
        tone: "dot-red",
        icon: <User size={11} />,
      };
    case "LEFT_UNSEEN":
      return { title: t("history.LEFT_UNSEEN"), tone: "dot-red", icon: <User size={11} /> };
    case "ARRIVAL_UNDONE":
    case "NO_SHOW_UNDONE":
      return { title: withWho(t(`history.${event.kind}`)), tone: "dot-amber-tint", icon: <Repeat size={11} /> };
    default:
      return {
        title: event.kind.charAt(0) + event.kind.slice(1).toLowerCase().replace(/_/g, " "),
        tone: "dot-blue-tint",
        icon: <Bell size={11} />,
      };
  }
}

export function VisitHistory({
  appointmentId,
  audience,
  fallback,
  children,
  refresh,
  className = "timeline",
}: {
  appointmentId: string;
  audience: Audience;
  /** The steps worked out from the visit's state, while the history loads. */
  fallback: ReactNode;
  /** What is still to come, after the history: the reminder. */
  children?: ReactNode;
  /** Changes when the visit does, so a move or a cancel is read again. */
  refresh?: string;
  className?: string;
}) {
  const { t, i18n } = useTranslation("visitPage");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const [events, setEvents] = useState<VisitEvent[] | null>(null);
  const [reminders, setReminders] = useState<VisitReminder[]>([]);

  useEffect(() => {
    let live = true;
    api<{ history?: VisitEvent[]; reminders?: VisitReminder[] }>(`/appointments/${encodeURIComponent(appointmentId)}`)
      .then((found) => {
        if (!live) return;
        setEvents(found.history ?? []);
        setReminders(found.reminders ?? []);
      })
      .catch(() => live && setEvents([]));
    return () => {
      live = false;
    };
  }, [appointmentId, refresh]);

  // What is still to come gives way to what happened, once it is on record.
  const after = reminders.length
    ? reminders.map((reminder, i) => (
        <ReminderStep key={`${reminder.channel}-${reminder.sentAt}-${i}`} reminder={reminder} audience={audience} />
      ))
    : children;
  if (!events || !events.length) {
    return (
      <ol className={className}>
        {fallback}
        {after}
      </ol>
    );
  }
  return (
    <ol className={className}>
      {events.map((event) => {
        const { title, tone, icon } = step(event, audience, t, lng);
        const known = event.reason ? reasonKey(event.reason) : undefined;
        return (
          <li key={event.appointmentEventId}>
            <span className={`timeline-dot ${tone}`}>{icon}</span>
            <span>
              <span className="timeline-title">{title}</span>
              <span className="timeline-sub">
                {dayShort(event.occurredAt, lng)}, {clock.time(event.occurredAt)}
                {event.reason && event.kind !== "LEFT_UNSEEN" ? ` · ${known ? t(`reason.${known}`) : event.reason}` : ""}
              </span>
            </span>
          </li>
        );
      })}
      {after}
    </ol>
  );
}
