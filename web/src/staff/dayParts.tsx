/**
 * What the day pages of the console share: reading the day and recording on
 * it, the day tiles, the card of one visit, the blue statement, and its facts.
 * The front desk (FrontDesk.tsx), the doctor (DoctorDay.tsx), the unit's manager
 * (UnitBoard.tsx) and the administrator (HospitalDay.tsx) build on them.
 */

import { type ComponentType, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";

import { api, type Me } from "../api/client";
import { startPolling } from "../api/network";
import { RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { PageTop } from "../components/PageTop";
import { Bell, Check, ChevronLeft, ChevronRight, User } from "../components/icons";
import { staffFailure } from "../components/refusals";
import { SearchSuggest } from "../components/SearchSuggest";
import { unconfirmed } from "../patient/answers";
import { type Appointment, clock } from "../patient/data";
import { dayLong, dayShort } from "../patient/homeText";
import {
  doctor,
  fullName,
  isDate,
  joinDirectory,
  minutesOf,
  mondayOf,
  noonOf,
  patientName,
  saidState,
  type StaffRole,
  scheduleUrl,
  shiftDate,
  today,
  useReminderAt,
  useSchedule,
  useStaffData,
} from "./data";
import { type countDay, groupOf, minutesLate } from "./deskView";
import { runsQueue } from "./Queue";

/** How often the day is read again while it is on screen: more than one person records on it. */
export const REFRESH_MS = 60_000;

export type DayAction = "arrive" | "no-show" | "start" | "complete";
const AFTER: Record<DayAction, string> = {
  arrive: "ARRIVED",
  "no-show": "NO_SHOW",
  start: "IN_CONSULTATION",
  complete: "COMPLETED",
};

/** One day of visits for the signed-in person, and what they record on it. */
export function useDay(role: StaffRole, me: Me) {
  const { t } = useTranslation("desk");
  const { t: tv } = useTranslation("visitPage");
  const [params, setParams] = useSearchParams();
  const date = isDate(params.get("date")) ? (params.get("date") as string) : today();
  const { state, reload } = useSchedule(scheduleUrl(role, me, me.clinicId ?? undefined, date));
  const schedule = state.status === "ready" ? state.data : undefined;
  useEffect(() => startPolling(() => reload(true), REFRESH_MS), [reload]);

  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // What was just recorded, shown at once and dropped when the day is read again.
  const [moved, setMoved] = useState<Record<string, string>>({});
  useEffect(() => setMoved({}), [schedule]);

  const visits = useMemo(
    () => (schedule?.appointments ?? []).map((a) => (moved[a.appointmentId] ? { ...a, state: moved[a.appointmentId] as string } : a)),
    [schedule, moved],
  );
  const named = useCallback((visit: Appointment) => fullName(patientName(schedule?.patients ?? {}, visit), t("patient")), [schedule, t]);

  function go(next: Record<string, string | null>) {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value === null) merged.delete(key);
      else merged.set(key, value);
    }
    setParams(merged, { replace: true });
  }

  async function record(visit: Appointment, action: DayAction) {
    setBusy(visit.appointmentId);
    setFailed(null);
    try {
      await api(`/appointments/${visit.appointmentId}/${action}`, { method: "POST" });
      setMoved((now) => ({ ...now, [visit.appointmentId]: AFTER[action] }));
      setSaid(t(`said.${action}`, { name: named(visit) }));
      navigator.vibrate?.(12);
      reload(true);
    } catch (caught) {
      setFailed(staffFailure(tv, caught, t("failed")));
      // It may have gone through: the day as it stands says which.
      reload(true);
    } finally {
      setBusy(null);
    }
  }

  return {
    params,
    go,
    date,
    isToday: date === today(),
    toDay: (to: string | null) => go({ date: to === today() ? null : to, visit: null, show: null }),
    state,
    reload,
    visits,
    named,
    record,
    busy,
    failed,
    said,
    hush: () => setSaid(null),
  };
}

/** What a visit is waiting for, in a few words, with the colour that carries it. `words` names a state for this reader. */
export function useStanding(words: Partial<Record<string, string>> = {}) {
  const { t } = useTranslation("desk");
  const { state } = useStaffData();
  const types = state.status === "ready" ? state.data.types : [];
  return (visit: Appointment, isToday: boolean): { text: string; tone: string } | null => {
    if (visit.state === "DISRUPTED") return { text: t("standing.newTime"), tone: "awaiting" };
    const group = groupOf(visit);
    if (group === "check") return { text: t("standing.check"), tone: "awaiting" };
    if (group === "due") {
      const late = isToday ? minutesLate(visit) : 0;
      if (late > 0) return { text: t("standing.late", { count: late }), tone: "awaiting" };
      // A procedure's time, until its patient agrees to it.
      const type = types.find((found) => found.appointmentTypeId === visit.appointmentTypeId);
      return unconfirmed(visit, type) ? { text: t("standing.unconfirmed"), tone: "awaiting" } : null;
    }
    const tone = group === "here" ? "confirmed" : visit.state.endsWith("CANCELLED") ? "cancelled" : "neutral";
    return { text: words[visit.state] ?? t(`state.${saidState(visit)}`), tone };
  };
}

/** The days around the one shown, each its own tile. A phone swipes on through the weeks either side. */
export function Days({ date, lng, swipe, onPick }: { date: string; lng: string; swipe: boolean; onPick: (date: string) => void }) {
  const { t } = useTranslation("desk");
  const strip = useRef<HTMLUListElement>(null);
  const monday = mondayOf(date);
  const first = swipe ? -7 : 0;
  const days = Array.from({ length: swipe ? 21 : 7 }, (_, i) => shiftDate(monday, first + i));
  // The week shown starts in view; the ones before and after are a swipe away.
  useEffect(() => {
    const list = strip.current;
    const start = list?.children[-first] as HTMLElement | undefined;
    if (list && start) list.scrollLeft = start.offsetLeft - (list.children[0] as HTMLElement).offsetLeft;
  }, [monday, first]);
  return (
    <nav className="desk-week-days" aria-label={t("day.week")}>
      {!swipe && (
        <RippleButton className="icon-button" aria-label={t("day.previousWeek")} onClick={() => onPick(shiftDate(date, -7))}>
          <ChevronLeft size={20} />
        </RippleButton>
      )}
      <ul className="desk-days" ref={strip}>
        {days.map((day) => {
          const [weekday] = dayShort(noonOf(day), lng).split(/[\s.]/);
          return (
            <li key={day}>
              <RippleButton
                className={`desk-date${day === date ? " desk-date-on" : ""}${day === today() ? " desk-date-today" : ""}`}
                aria-label={dayLong(noonOf(day), lng)}
                aria-current={day === date ? "date" : undefined}
                onClick={() => onPick(day)}
              >
                <span>{weekday}</span>
                <b>{Number(day.slice(8))}</b>
              </RippleButton>
            </li>
          );
        })}
      </ul>
      {!swipe && (
        <RippleButton className="icon-button" aria-label={t("day.nextWeek")} onClick={() => onPick(shiftDate(date, 7))}>
          <ChevronRight size={20} />
        </RippleButton>
      )}
    </nav>
  );
}

/**
 * One visit on a card of its own. The card opens the visit; what is recorded
 * about it is a button beside, not inside, so neither press is a miss for the
 * other. The one that matters most can be the blue one.
 */
export function VisitCard({
  visit,
  name,
  detail,
  standing,
  on = false,
  blue = false,
  busy,
  onOpen,
  act,
  onAnswer,
}: {
  visit: Appointment;
  name: string;
  /** With whom or where, and for what: a line each when there is little room. */
  detail: (string | null | undefined)[];
  standing: { text: string; tone: string } | null;
  on?: boolean;
  blue?: boolean;
  busy: string | null;
  onOpen: () => void;
  /** The one thing recorded from the list. `named` says for whom, to a screen reader. */
  act?: { text: string; named: string; run: () => void };
  /** Given where the card itself asks whether they came. */
  onAnswer?: (came: boolean) => void;
}) {
  const { t } = useTranslation("desk");
  const look = [on && "desk-card-on", blue && "desk-card-next", groupOf(visit) === "done" && "desk-card-done", act && "desk-card-arrives"];
  return (
    <li className={["desk-card", ...look].filter(Boolean).join(" ")}>
      <RippleButton className="desk-card-open" aria-current={on || undefined} onClick={onOpen}>
        <span className="desk-card-when">
          <b>{clock.time(visit.startAt)}</b>
          <span>{t("minutes", { count: minutesOf(visit) })}</span>
        </span>
        {standing && <span className={`desk-standing desk-standing-${standing.tone}`}>{standing.text}</span>}
        <span className="desk-card-name">{name}</span>
        <span className="desk-card-what">
          {detail.filter(Boolean).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </span>
      </RippleButton>
      {act && (
        <RippleButton
          className="desk-arrive"
          disabled={busy !== null}
          aria-busy={busy === visit.appointmentId || undefined}
          aria-label={act.named}
          onClick={act.run}
        >
          <Check size={18} />
          {act.text}
        </RippleButton>
      )}
      {onAnswer && (
        <div className="desk-answers">
          <RippleButton className="desk-answer desk-answer-yes" disabled={busy !== null} onClick={() => onAnswer(true)}>
            <Check size={18} />
            {t("open.came")}
          </RippleButton>
          <RippleButton className="desk-answer" disabled={busy !== null} onClick={() => onAnswer(false)}>
            {t("open.missed")}
          </RippleButton>
        </div>
      )}
    </li>
  );
}

const SAID: Record<string, string> = { awaiting: "said-wait", confirmed: "said-good", cancelled: "said-bad" };

/** One visit in a line of a list: when, who, with whom, how it stands in a word, and the one thing recorded from here. */
export function VisitRow({
  visit,
  name,
  detail,
  standing,
  on = false,
  busy,
  onOpen,
  act,
  onAnswer,
}: Omit<Parameters<typeof VisitCard>[0], "blue">) {
  const { t } = useTranslation("desk");
  return (
    <li className={`desk-card day-row${on ? " desk-card-on" : ""}`}>
      <RippleButton className="day-row-open" aria-current={on || undefined} onClick={onOpen}>
        <span className="day-row-at">{clock.time(visit.startAt)}</span>
        <span className="day-row-who">
          <b className="desk-card-name">{name}</b>
          {detail.filter(Boolean).map((line) => (
            <span key={line} className="day-row-for">
              {line}
            </span>
          ))}
          {standing && <strong className={SAID[standing.tone]}>{standing.text}</strong>}
        </span>
      </RippleButton>
      {act && (
        <RippleButton
          className="do"
          disabled={busy !== null}
          aria-busy={busy === visit.appointmentId || undefined}
          aria-label={act.named}
          onClick={act.run}
        >
          <Check size={18} />
          {act.text}
        </RippleButton>
      )}
      {onAnswer && (
        <div className="day-row-answers">
          <RippleButton className="do" disabled={busy !== null} onClick={() => onAnswer(true)}>
            {t("open.came")}
          </RippleButton>
          <RippleButton className="do" disabled={busy !== null} onClick={() => onAnswer(false)}>
            {t("open.missed")}
          </RippleButton>
        </div>
      )}
    </li>
  );
}

/** The page's one strong card: a visit with something to do about it. With nothing to do it is only white. */
export function NowCard({
  visit,
  name,
  what,
  date,
  calm,
  children,
}: {
  visit: Appointment;
  name: string;
  /** What it is waiting for, and when. */
  what: string;
  date: string;
  calm: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation("desk");
  const { state: directory } = useStaffData();
  const { clinician, type } = joinDirectory(directory.status === "ready" ? directory.data : undefined, visit);
  return (
    <section className={`care-next desk-next now${calm ? " now-calm" : ""}`} aria-label={t("open.label")}>
      <p className="now-what">{what}</p>
      <h2>{name}</h2>
      <p>
        {[visit.sessionId ? t("place", { place: visit.position ?? "" }) : clinician && doctor(clinician), type?.name]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <div className="now-acts">
        {children}
        <Link className="care-action" to={`/console/visits/${visit.appointmentId}?date=${date}`}>
          <b>{t("open.visit")}</b>
        </Link>
      </div>
    </section>
  );
}

/** The day in numbers: how many are booked, and of the rest those there are any of. */
export function DayCounts({ counts, ahead }: { counts: ReturnType<typeof countDay>; ahead: boolean }) {
  const { t } = useTranslation("desk");
  // Nobody has come to, or missed, a day that is still ahead.
  const rest = ahead ? [] : (["arrived", "waiting", "missed"] as const).filter((id) => counts[id] > 0);
  return (
    <ul className="day-counts" aria-label={t("sum.label")}>
      {(["booked", ...rest] as const).map((id) => (
        <li key={id}>{t(`sum.${id}`, { count: counts[id] })}</li>
      ))}
    </ul>
  );
}

/** One visit as the page's statement: who, when, for what, and the buttons for what happens next. */
export function Statement({
  visit,
  name,
  tag,
  date,
  own = false,
  children,
}: {
  visit: Appointment;
  name: string;
  tag: string;
  date: string;
  /** The reader is the clinician, so the card does not tell them their own name. */
  own?: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation("desk");
  const { state: directory } = useStaffData();
  const { clinician, type } = joinDirectory(directory.status === "ready" ? directory.data : undefined, visit);
  return (
    <section className="care-next desk-next" aria-label={t("open.label")}>
      <p className="care-eyebrow">{tag.toUpperCase()}</p>
      <h2>{name}</h2>
      <p className="care-who">{t("open.when", { time: clock.time(visit.startAt), count: minutesOf(visit) })}</p>
      <p className="care-where">
        {[visit.sessionId ? t("place", { place: visit.position ?? "" }) : !own && clinician && doctor(clinician), type?.name]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {groupOf(visit) === "check" && <p className="care-reminder">{t("open.ask")}</p>}
      <div className="care-actions">
        {children}
        <Link className="care-action" to={`/console/visits/${visit.appointmentId}?date=${date}`}>
          <b>{t("open.visit")}</b>
        </Link>
      </div>
    </section>
  );
}

/** The statement's buttons: the main one, and for a visit nobody recorded, both answers. */
export function MainAction({ text, busy, onPress }: { text: string; busy: boolean; onPress: () => void }) {
  return (
    <RippleButton className="care-action care-action-main" disabled={busy} onClick={onPress}>
      <Check size={19} />
      <b>{text}</b>
    </RippleButton>
  );
}

export function CameOrNot({ busy, onAnswer }: { busy: boolean; onAnswer: (came: boolean) => void }) {
  const { t } = useTranslation("desk");
  return (
    <>
      <MainAction text={t("open.came")} busy={busy} onPress={() => onAnswer(true)} />
      <RippleButton className="care-action" disabled={busy} onClick={() => onAnswer(false)}>
        <b>{t("open.missed")}</b>
      </RippleButton>
    </>
  );
}

export function Facts({ visit, lng }: { visit: Appointment; lng: string }) {
  const { t } = useTranslation("desk");
  const reminder = useReminderAt()(visit);
  const at = (instant: string | Date) => `${dayShort(instant, lng)}, ${clock.time(instant)}`;
  return (
    <dl className="desk-facts">
      <Fact label={t("facts.reference")}>{visit.reference}</Fact>
      <Fact label={t("facts.booked")}>
        {[t(`channel.${visit.channel ?? "ONLINE"}`, { defaultValue: "" }), at(visit.createdAt)].filter(Boolean).join(" · ")}
      </Fact>
      {groupOf(visit) === "due" && (
        <Fact label={t("facts.reminder")}>
          <Bell size={15} />
          {!reminder
            ? t("facts.noReminder")
            : reminder.getTime() > Date.now()
              ? t("facts.reminderAt", { at: at(reminder) })
              : t("facts.reminderDue", { at: at(reminder) })}
        </Fact>
      )}
    </dl>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

/**
 * The head of a unit's day: the day by its name, the ways to another, the
 * search and booking, then the day tiles (PageTop.tsx).
 */
export function DayHead({
  me,
  phone,
  date,
  onPick,
  clinician,
  query,
  onQuery: setQuery,
  onClinician,
  reading = false,
  line,
  children,
}: {
  me: Me;
  phone: boolean;
  date: string;
  onPick: (date: string | null) => void;
  /** The clinician whose visits alone are shown, kept on the way to the week. */
  clinician: string | null;
  query: string;
  onQuery: (words: string) => void;
  onClinician: (id: string) => void;
  /** The reader books nothing and calls nobody, so neither is offered. */
  reading?: boolean;
  /** The day in a few words, in place of its date: the tiles below say that. Empty while it is being read. */
  line?: string;
  /** More to choose from, beside the day. */
  children?: ReactNode;
}) {
  const { t, i18n } = useTranslation("desk");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state: directory } = useStaffData();
  const data = directory.status === "ready" ? directory.data : undefined;
  const queue = !reading && runsQueue(data?.types ?? [], me.clinicId);
  const isToday = date === today();
  const search = (
    <SearchSuggest
      className="top-search"
      label={t("search.label")}
      placeholder={t("search.label")}
      value={query}
      onChange={setQuery}
      groups={[
        {
          id: "clinicians",
          label: t("search.clinicians"),
          icon: User,
          items: (data?.clinicians ?? [])
            .filter((c) => !me.clinicId || c.clinicId === me.clinicId)
            .map((c) => ({
              id: c.clinicianProfileId,
              label: doctor(c),
              match: fullName(c),
              hint: t("search.theirDay"),
              onPick: () => {
                setQuery("");
                onClinician(c.clinicianProfileId);
              },
            })),
        },
      ]}
    />
  );
  const inFull = <p className="top-line">{line || dayShort(noonOf(date), lng)}</p>;
  const pickDay = <DatePickerMenu value={date} label={t("day.pick")} buttonClass="icon-button" align="end" onChange={onPick} />;
  const week = `/console/week?date=${date}${reading && me.clinicId ? `&clinic=${me.clinicId}` : ""}${clinician ? `&clinician=${clinician}` : ""}`;

  return (
    <>
      <PageTop
        title={isToday ? t("day.back") : dayShort(noonOf(date), lng)}
        wide={line !== undefined}
        under={
          phone ? (
            <div className="top-links">
              {(isToday || line) && inFull}
              <span className="top-ways">
                {!isToday && (
                  <RippleButton className="top-link" onClick={() => onPick(null)}>
                    {t("day.back")}
                  </RippleButton>
                )}
                <Link className="top-link" to={week}>
                  {t("week")}
                </Link>
              </span>
            </div>
          ) : (
            <>
              {(isToday || line) && inFull}
              {!isToday && (
                <RippleButton className="desk-today" onClick={() => onPick(null)}>
                  {t("day.back")}
                </RippleButton>
              )}
              {pickDay}
              <Link className="desk-week" to={week}>
                {t("week")}
              </Link>
              {children}
            </>
          )
        }
        search={{ value: query, onChange: setQuery, label: t("search.open"), field: search }}
        tools={
          phone
            ? pickDay
            : queue && (
                <Link className="desk-queue" to="/console/queue">
                  {t("queue")}
                </Link>
              )
        }
        add={reading ? undefined : { text: t("book"), to: "/console/book" }}
      />
      <Days date={date} lng={lng} swipe={phone} onPick={onPick} />
    </>
  );
}

/** Something that asks for a person: what it is, what it means, and the one thing to do. */
export function NeedCard({
  icon: IconComponent,
  title,
  body,
  children,
}: {
  icon: ComponentType<{ size?: number }>;
  title: string;
  body: string;
  children: ReactNode;
}) {
  return (
    <article className="unit-need">
      <span className="unit-need-icon" aria-hidden="true">
        <IconComponent size={20} />
      </span>
      <h3>{title}</h3>
      <p>{body}</p>
      {children}
    </article>
  );
}

/**
 * A card that opens one thing: what it is, a line about it, and nothing else
 * to press. For what asks for a person the mark is amber; for the rest it is
 * plain.
 */
export function OpenRow({
  mark,
  plain = false,
  title,
  body,
  end,
  ...way
}: {
  /** An icon, or somebody's initials. */
  mark: ReactNode;
  plain?: boolean;
  title: string;
  body: string;
  /** A word in place of the arrow, where the card does something rather than open. */
  end?: string;
} & ({ to: string } | { run: () => void })) {
  const face = (
    <>
      <span className={`unit-need-icon${plain ? " open-row-plain" : ""}`} aria-hidden="true">
        {mark}
      </span>
      <span className="open-row-said">
        <b>{title}</b>
        <span>{body}</span>
      </span>
      {end ? <strong>{end}</strong> : <ChevronRight size={18} />}
    </>
  );
  return (
    <li>
      {"to" in way ? (
        <Link className="open-row" to={way.to}>
          {face}
        </Link>
      ) : (
        <RippleButton className="open-row" onClick={way.run}>
          {face}
        </RippleButton>
      )}
    </li>
  );
}
