/**
 * A week of days and the free times on the chosen one, for one clinician and
 * one visit type. Shared by Find care (patient/BookDoctor.tsx), the Move
 * pop-up (MoveVisit.tsx) and the desk's booking (staff/BookForPatient.tsx), so
 * all offer times the same way. Free times come from the week search
 * (NFR-PERF-01), so what is offered is what the server would accept.
 */

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { Notice } from "./controls";
import { DatePickerMenu } from "./DatePickerMenu";
import { ChevronLeft, ChevronRight } from "./icons";
import { LoadingIndicator } from "./LoadingIndicator";
import { LoadingPane } from "./LoadingPane";

export interface Slot {
  startAt: string;
  endAt: string;
}

const WEEK = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function shift(date: string, byDays: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + byDays * DAY_MS).toISOString().slice(0, 10);
}

/** The free starts of a run of dates, up to a week, in one request. */
export async function freeWeek(clinicianId: string, typeId: string, from: string, to: string): Promise<Record<string, Slot[]>> {
  const found = await api<{ days: Record<string, Slot[]> }>(
    `/clinicians/${encodeURIComponent(clinicianId)}/slots?from=${from}&to=${to}&typeId=${encodeURIComponent(typeId)}`,
  );
  return found.days;
}

export function WeekSlots({
  clinicianId,
  typeId,
  slot,
  onSlot,
  dayLabel = "DAY",
  timeLabel = "TIME",
  fresh = 0,
  onlyToday = false,
  until,
  calendar = false,
  onFailure,
  none,
}: {
  clinicianId: string;
  typeId: string;
  slot: Slot | null;
  onSlot: (slot: Slot | null) => void;
  dayLabel?: string;
  timeLabel?: string;
  /** Bumped to read the week again, after a time was taken. */
  fresh?: number;
  /** A walk-in: today only. */
  onlyToday?: boolean;
  /** The last date that can be booked, where the visit type sets one. */
  until?: string;
  /** Any date can be jumped to, not only the next week. */
  calendar?: boolean;
  /** Told that the week could not be read. Without it, that is said here, with a way to try again. */
  onFailure?: (message: string) => void;
  /** Said in place of the times when no day shown has one; given a way to turn to the next week, if there is one. */
  none?: (nextWeek: (() => void) | undefined) => ReactNode;
}) {
  const { t, i18n } = useTranslation("visitPage");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const today = clock.isoDate(new Date());
  const [weekStart, setWeekStart] = useState(today);
  const [counts, setCounts] = useState<Record<string, Slot[] | undefined>>({});
  const [day, setDay] = useState<string | null>(null);
  // The day somebody chose is theirs through a second reading of the week.
  const wanted = useRef<string | null>(null);
  // The week could not be read, which is not the same as nothing being free.
  const [unread, setUnread] = useState(false);
  const [again, setAgain] = useState(0);
  const week = useMemo(
    () => (onlyToday ? [today] : Array.from({ length: WEEK }, (_, n) => shift(weekStart, n))),
    [weekStart, onlyToday, today],
  );

  useEffect(() => {
    if (!clinicianId || !typeId) return;
    let live = true;
    const open = week.filter((date) => date >= today && !(until && date > until));
    setUnread(false);
    setDay(null);
    setCounts(Object.fromEntries(week.filter((date) => !open.includes(date)).map((date) => [date, []])));
    if (!open.length) return;
    freeWeek(clinicianId, typeId, open[0] as string, open[open.length - 1] as string)
      .then((days) => {
        if (!live) return;
        const next: Record<string, Slot[]> = {};
        for (const date of week) next[date] = open.includes(date) ? (days[date] ?? []) : [];
        setCounts(next);
        const free = week.filter((date) => next[date]?.length);
        setDay(free.find((date) => date === wanted.current) ?? free[0] ?? null);
      })
      .catch(() => {
        if (!live) return;
        setUnread(true);
        onFailure?.(t("slots.broken"));
      });
    return () => {
      live = false;
    };
    // onFailure is a callback prop; the week is what decides a read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clinicianId, typeId, week, today, until, fresh, again]);

  const slots = day ? counts[day] : undefined;
  /** Another week: a time chosen in this one is let go with it. */
  const turnTo = (date: string) => {
    setWeekStart(date < today ? today : date);
    onSlot(null);
  };
  const more = !until || (week[week.length - 1] as string) < until;
  const nextWeek = () => turnTo(shift(weekStart, WEEK));
  const empty = !day && week.every((date) => counts[date] !== undefined);
  // Two months side by side are said short, so they stay on the line.
  const turns = (week[0] as string).slice(0, 7) !== (week[week.length - 1] as string).slice(0, 7);
  const months = (turns ? [week[0], week[week.length - 1]] : [week[0]]).map((date) =>
    new Intl.DateTimeFormat(lng === "fr" ? "fr-FR" : "en-GB", { month: turns ? "short" : "long", timeZone: "UTC" }).format(
      new Date(`${date}T12:00:00Z`),
    ),
  );

  return (
    <>
      <div className="row-head">
        <p className="dialog-label">
          {dayLabel}
          {calendar && <span className="week-month">{months.join(" / ")}</span>}
        </p>
        {!onlyToday && (
          <div className="week-nav">
            <button
              type="button"
              className="icon-button"
              aria-label={t("slots.previous")}
              disabled={weekStart <= today}
              onClick={() => turnTo(shift(weekStart, -WEEK))}
            >
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="icon-button" aria-label={t("slots.next")} disabled={!more} onClick={nextWeek}>
              <ChevronRight size={16} />
            </button>
            {calendar && (
              <DatePickerMenu
                value={day ?? weekStart}
                minDate={today}
                maxDate={until}
                label={t("slots.pick")}
                buttonClass="icon-button"
                align="end"
                onChange={turnTo}
              />
            )}
          </div>
        )}
      </div>
      <div className="days" role="radiogroup" aria-label={t("slots.day")} key={weekStart}>
        {week.map((date) => {
          const free = counts[date];
          const on = date === day;
          return (
            <button
              key={date}
              type="button"
              role="radio"
              aria-checked={on}
              className={`day${on ? " day-on" : ""}${free && !free.length ? " day-closed" : ""}`}
              disabled={!free?.length}
              onClick={() => {
                wanted.current = date;
                setDay(date);
                onSlot(null);
              }}
            >
              <span className="day-name">{dayShort(`${date}T12:00:00Z`, lng).split(/[\s.]/)[0]}</span>
              <span className="day-number">{Number(date.slice(8))}</span>
              <span className="day-free">
                {free === undefined ? (
                  unread ? (
                    t("slots.unread")
                  ) : (
                    <LoadingIndicator size={12} label={t("slots.checking")} />
                  )
                ) : free.length ? (
                  t("slots.free", { count: free.length })
                ) : (
                  t("slots.none")
                )}
              </span>
            </button>
          );
        })}
      </div>

      {unread && !onFailure && (
        <Notice tone="error">
          {t("slots.broken")}{" "}
          <button type="button" className="link" onClick={() => setAgain((n) => n + 1)}>
            {t("tryAgain")}
          </button>
        </Notice>
      )}
      {empty && none?.(more ? nextWeek : undefined)}
      {!(empty && none) && !unread && <p className="dialog-label">{timeLabel}</p>}
      <div className="slots move-slots" role="radiogroup" aria-label={t("slots.time")} hidden={Boolean(empty && none) || unread}>
        {slots?.map((option) => {
          const on = option.startAt === slot?.startAt;
          return (
            <button
              key={option.startAt}
              type="button"
              role="radio"
              aria-checked={on}
              className={`slot${on ? " slot-on" : ""}`}
              onClick={() => onSlot(option)}
            >
              {clock.time(option.startAt)}
            </button>
          );
        })}
        {slots && !slots.length && <p className="empty">{t("slots.noneDay")}</p>}
        {!slots && !empty && !unread && <LoadingPane className="compact" label={t("slots.finding")} />}
        {empty && !none && <p className="empty">{t(onlyToday ? "slots.noneToday" : "slots.noneWeek")}</p>}
      </div>
    </>
  );
}
