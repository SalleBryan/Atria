/**
 * A week of days and the free times on the chosen one: Find care's day chips
 * and time slots, for one clinician and one visit type. Shared by the Move
 * dialog (MoveVisit.tsx) and the desk's booking (staff/BookForPatient.tsx), so
 * both offer times the same way. Free times come from the week search Find
 * care uses, so what is offered is what the server would accept.
 */

import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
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

export function WeekSlots({
  clinicianId,
  typeId,
  slot,
  onSlot,
  dayLabel = "DAY",
  timeLabel = "TIME",
  fresh = 0,
  onlyToday = false,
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
  onFailure?: (message: string) => void;
  /** Said in place of the times when no day shown has one; given a way to turn to the next week. */
  none?: (nextWeek: () => void) => ReactNode;
}) {
  const { t, i18n } = useTranslation("visitPage");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const today = clock.isoDate(new Date());
  const [weekStart, setWeekStart] = useState(today);
  const [counts, setCounts] = useState<Record<string, Slot[] | undefined>>({});
  const [day, setDay] = useState<string | null>(null);
  const week = useMemo(
    () => (onlyToday ? [today] : Array.from({ length: WEEK }, (_, n) => shift(weekStart, n))),
    [weekStart, onlyToday, today],
  );

  useEffect(() => {
    if (!clinicianId || !typeId) return;
    let live = true;
    const from = week[0] as string;
    const to = week[week.length - 1] as string;
    setCounts({});
    setDay(null);
    api<{ days: Record<string, Slot[]> }>(
      `/clinicians/${encodeURIComponent(clinicianId)}/slots?from=${from}&to=${to}&typeId=${encodeURIComponent(typeId)}`,
    )
      .then((found) => {
        if (!live) return;
        const next: Record<string, Slot[]> = {};
        for (const date of week) next[date] = date < today ? [] : (found.days[date] ?? []);
        setCounts(next);
        setDay(week.find((date) => (next[date] ?? []).length) ?? null);
      })
      .catch(() => live && onFailure?.(t("slots.broken")));
    return () => {
      live = false;
    };
    // onFailure is a callback prop; the week is what decides a read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clinicianId, typeId, week, today, fresh]);

  const slots = day ? counts[day] : undefined;
  const nextWeek = () => setWeekStart((start) => shift(start, WEEK));
  const empty = !day && counts[week[0] as string] !== undefined;

  return (
    <>
      <div className="row-head">
        <p className="dialog-label">{dayLabel}</p>
        {!onlyToday && (
          <div className="week-nav">
            <button
              type="button"
              className="icon-button"
              aria-label={t("slots.previous")}
              disabled={weekStart <= today}
              onClick={() => setWeekStart((start) => (shift(start, -WEEK) < today ? today : shift(start, -WEEK)))}
            >
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="icon-button" aria-label={t("slots.next")} onClick={nextWeek}>
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      <div className="days" role="radiogroup" aria-label={t("slots.day")}>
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
                setDay(date);
                onSlot(null);
              }}
            >
              <span className="day-name">{dayShort(`${date}T12:00:00Z`, lng).split(/[\s.]/)[0]}</span>
              <span className="day-number">{Number(date.slice(8))}</span>
              <span className="day-free">
                {free === undefined ? (
                  <LoadingIndicator size={12} label={t("slots.checking")} />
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

      {empty && none?.(nextWeek)}
      {!(empty && none) && <p className="dialog-label">{timeLabel}</p>}
      <div className="slots move-slots" role="radiogroup" aria-label={t("slots.time")} hidden={Boolean(empty && none)}>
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
        {!slots && !empty && (day || none) && <LoadingPane className="compact" label={t("slots.finding")} />}
        {empty && !none && <p className="empty">{t(onlyToday ? "slots.noneToday" : "slots.noneWeek")}</p>}
      </div>
    </>
  );
}
