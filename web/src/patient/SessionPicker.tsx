/**
 * Choosing a place in the outpatient queue: a day, then a part of it.
 *
 * A patient takes their own place with it (JoinQueue.tsx) and the desk gives
 * one with it (staff/BookForPatient.tsx). Nobody chooses a doctor here: they
 * are seen by whoever is free when their turn comes (FR-BKG-11).
 */

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { Calendar } from "../components/icons";
import { noon, useCareWords } from "./careWords";
import { dayShort } from "./homeText";
import { nextPlaces, type Session } from "./queueSessions";

/** Days shown in the row; the calendar has the rest. */
const DAYS = 7;

/** Which day and which session are chosen, out of the ones there are. */
export function useSessionChoice(sessions: readonly Session[] | null) {
  const [picked, setPicked] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const next = useMemo(() => nextPlaces(sessions ?? []), [sessions]);
  const days = useMemo(() => [...new Set((sessions ?? []).map((s) => s.sessionDate))].sort(), [sessions]);
  // The first day with a place is chosen for them; they can move it.
  const day = picked ?? next?.sessionDate ?? null;
  const onDay = (sessions ?? []).filter((s) => s.sessionDate === day);
  // A session that filled up while it was being chosen is no longer a choice,
  // and a day with a single session has nothing to choose. A session never
  // takes the place of another by itself, so what is pressed is what was read.
  const session = onDay.find((s) => s.remaining > 0 && (s.sessionId === chosen || onDay.length === 1));
  return {
    /** The day somebody chose, rather than the one put forward. */
    picked,
    day,
    days,
    onDay,
    /** What was pressed, though it may have filled up since. */
    chosen,
    session,
    next,
    pickDay: (date: string | null) => {
      setPicked(date);
      setChosen(null);
    },
    pickSession: (s: Session) => {
      setPicked(s.sessionDate);
      setChosen(s.sessionId);
    },
  };
}

export function SessionPicker({
  sessions,
  choice: { day, days, onDay, session, pickDay, pickSession },
  oneDay = false,
  onPick,
}: {
  sessions: readonly Session[];
  choice: ReturnType<typeof useSessionChoice>;
  /** There is only one day it can be for, so only the part of it is asked. */
  oneDay?: boolean;
  /** A session was pressed. */
  onPick?: () => void;
}) {
  const { t, lng, range, upper } = useCareWords();
  const { t: tv } = useTranslation("visitPage");
  const row = day && !days.slice(0, DAYS).includes(day) ? [day, ...days.filter((d) => d !== day)].slice(0, DAYS) : days.slice(0, DAYS);
  return (
    <>
      {!oneDay && (
        <>
          <div className="row-head">
            <p className="dialog-label">{t("queue.day")}</p>
            <div className="week-nav">
              <DatePickerMenu
                value={day}
                minDate={days[0]}
                maxDate={days[days.length - 1]}
                label={t("queue.pick")}
                buttonClass="icon-button"
                align="end"
                onChange={pickDay}
              />
            </div>
          </div>
          <div className="days" role="radiogroup" aria-label={t("queue.day")}>
            {row.map((date) => {
              const held = sessions.filter((s) => s.sessionDate === date);
              const places = held.reduce((n, s) => n + s.remaining, 0);
              const on = date === day;
              return (
                <button
                  key={date}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={!places}
                  className={`day${on ? " day-on" : ""}${places ? "" : " day-closed"}`}
                  onClick={() => pickDay(date)}
                >
                  <span className="day-name">{dayShort(noon(date), lng).split(/[\s.]/)[0]}</span>
                  <span className="day-number">{Number(date.slice(8))}</span>
                  <span className="day-free">
                    {places ? t("queue.places", { count: places }) : held.length ? t("queue.full") : tv("slots.none")}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
      <p className="dialog-label">{t("queue.part")}</p>
      {onDay.length ? (
        <ul className="care-sessions" role="radiogroup" aria-label={t("queue.part")}>
          {onDay.map((s) => {
            const on = s === session;
            return (
              <li key={s.sessionId}>
                <RippleButton
                  role="radio"
                  aria-checked={on}
                  disabled={!s.remaining}
                  className={`care-session${on ? " care-session-on" : ""}`}
                  onClick={() => {
                    pickSession(s);
                    onPick?.();
                  }}
                >
                  <b>{upper(t(`part.${s.partOfDay}`))}</b>
                  <span>{range(s.startTime, s.endTime)}</span>
                  <span>{s.remaining ? t("queue.left", { count: s.remaining }) : t("queue.full")}</span>
                </RippleButton>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="care-no-session">
          <Calendar size={17} />
          {t("queue.noneDay")}
        </p>
      )}
    </>
  );
}
