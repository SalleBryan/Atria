/**
 * The receptionist's day (redesigned 2026-12-23, and again the same day from
 * the owner's notes): who is still to come, who is here, and who never showed.
 *
 * Everything stands apart: a tile for each day, a tab for each group, and a
 * card for each visit with its own button, never rows packed in one box. On a
 * phone the next arrival is the blue card at the head of the list, and booking
 * is in the bar, so nothing floats over a button. On a wide screen the person
 * chosen stays open beside the list.
 *
 * Moving and cancelling stay on the visit itself.
 */

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { api, type Me } from "../api/client";
import { startPolling } from "../api/network";
import { Notice, RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { EmptyState } from "../components/EmptyState";
import { Bell, Calendar, Check, ChevronLeft, ChevronRight, Clock, Close, Plus, Pulse, Search, User, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { rank, SearchSuggest } from "../components/SearchSuggest";
import { useTier } from "../layout/fit";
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
  reminderAt,
  scheduleUrl,
  shiftDate,
  today,
  useSchedule,
  useStaffData,
} from "./data";
import { type DeskGroup, groupOf, minutesLate, sortDay } from "./deskView";
import { sentence } from "./labels";
import { runsQueue } from "./Queue";
import { Snackbar } from "./Snackbar";

/** How often the list is read again while it is on screen: arrivals are recorded at more than one desk. */
const REFRESH_MS = 60_000;

type Show = "due" | "here" | "check" | "all";
const SHOWS: readonly Show[] = ["due", "here", "check", "all"];
/** The tabs. "check" is a question with a card of its own, there only while it has someone to ask about. */
const TABS = ["due", "here", "all"] as const;

export function FrontDesk({ me }: { me: Me }) {
  const { t, i18n } = useTranslation("desk");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state: directory } = useStaffData();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const phone = useTier() === "mobile";
  const data = directory.status === "ready" ? directory.data : undefined;

  const date = isDate(params.get("date")) ? (params.get("date") as string) : today();
  const isToday = date === today();
  const { state, reload } = useSchedule(scheduleUrl("RECEPTIONIST", me, me.clinicId ?? undefined, date));
  const schedule = state.status === "ready" ? state.data : undefined;
  useEffect(() => startPolling(() => reload(true), REFRESH_MS), [reload]);

  const [query, setQuery] = useState("");
  // A phone keeps the search behind its button until it is asked for.
  const [searching, setSearching] = useState(false);
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    if (searching) top.current?.querySelector("input")?.focus();
  }, [searching]);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // What was just recorded, shown at once and dropped when the list is read again.
  const [moved, setMoved] = useState<Record<string, string>>({});
  useEffect(() => setMoved({}), [schedule]);

  const chosen = params.get("clinician");
  const named = useCallback((visit: Appointment) => fullName(patientName(schedule?.patients ?? {}, visit), t("patient")), [schedule, t]);
  const theirs = useMemo(
    () =>
      (schedule?.appointments ?? [])
        .map((a) => (moved[a.appointmentId] ? { ...a, state: moved[a.appointmentId] as Appointment["state"] } : a))
        .filter((a) => !chosen || a.clinicianProfileId === chosen),
    [schedule, moved, chosen],
  );
  const day = sortDay(theirs);

  const asked = params.get("show") as Show | null;
  const show: Show = !isToday ? "all" : asked && SHOWS.includes(asked) ? asked : "due";
  const words = query.trim();
  const listed = words
    ? day.all.filter((a) => {
        const { clinician, type } = joinDirectory(data, a);
        return rank([named(a), a.reference, doctor(clinician, ""), type?.name ?? ""].join(" "), words) > 0;
      })
    : day[show];
  const pages = usePages(listed, PAGE_ROWS, `${date}|${show}|${chosen}|${words}`);
  const selected =
    day.all.find((a) => a.appointmentId === params.get("visit")) ??
    (isToday && !words && (show === "due" || show === "all") ? day.next : undefined) ??
    listed[0];

  function go(next: Record<string, string | null>) {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value === null) merged.delete(key);
      else merged.set(key, value);
    }
    setParams(merged, { replace: true });
  }
  const toDay = (to: string | null) => go({ date: to === today() ? null : to, visit: null, show: null });

  async function record(visit: Appointment, action: "arrive" | "no-show") {
    setBusy(visit.appointmentId);
    setFailed(null);
    try {
      await api(`/appointments/${visit.appointmentId}/${action}`, { method: "POST" });
      setMoved((now) => ({ ...now, [visit.appointmentId]: action === "arrive" ? "ARRIVED" : "NO_SHOW" }));
      setSaid(t(action === "arrive" ? "said.arrived" : "said.missed", { name: named(visit) }));
      navigator.vibrate?.(12);
      reload(true);
    } catch (caught) {
      setFailed(caught instanceof Error ? sentence(caught.message) : t("failed"));
    } finally {
      setBusy(null);
    }
  }

  const clinicians = useMemo(
    () =>
      (data?.clinicians ?? [])
        .filter((c) => c.clinicId === me.clinicId)
        .map((c) => ({
          id: c.clinicianProfileId,
          label: doctor(c),
          match: fullName(c),
          hint: t("search.theirDay"),
          onPick: () => {
            setQuery("");
            go({ clinician: c.clinicianProfileId, visit: null });
          },
        })),
    [data, me.clinicId, t, params],
  );
  const chosenName = chosen ? doctor(data?.clinicians.find((c) => c.clinicianProfileId === chosen)) : null;
  const queue = runsQueue(data?.types ?? [], me.clinicId);
  const week = `/console/week?date=${date}${chosen ? `&clinician=${chosen}` : ""}`;

  const search = (
    <SearchSuggest
      className="top-search"
      label={t("search.label")}
      placeholder={t("search.label")}
      value={query}
      onChange={setQuery}
      groups={[{ id: "clinicians", label: t("search.clinicians"), icon: User, items: clinicians }]}
    />
  );
  const heading = <h1>{isToday ? t("day.today", { day: dayShort(noonOf(date), lng) }) : dayShort(noonOf(date), lng)}</h1>;
  const backToToday = !isToday && (
    <RippleButton className="desk-today" onClick={() => toDay(null)}>
      {t("day.back")}
    </RippleButton>
  );
  const pickDay = <DatePickerMenu value={date} label={t("day.pick")} buttonClass="icon-button" align="end" onChange={toDay} />;
  const toWeek = (
    <Link className="desk-week" to={week}>
      {t("week")}
    </Link>
  );

  const acts = { busy, onRecord: record, today: isToday };
  return (
    <div className="desk">
      {phone ? (
        <>
          <header className="care-bar" ref={top}>
            {searching ? (
              <>
                {search}
                <RippleButton
                  className="icon-button"
                  aria-label={t("search.close")}
                  onClick={() => {
                    setQuery("");
                    setSearching(false);
                  }}
                >
                  <Close size={20} />
                </RippleButton>
              </>
            ) : (
              <>
                <span className="care-logo" aria-hidden="true">
                  <Pulse size={20} />
                </span>
                <span className="care-wordmark">ATRIA</span>
                <RippleButton className="icon-button" aria-label={t("search.open")} onClick={() => setSearching(true)}>
                  <Search size={21} />
                </RippleButton>
                <Link className="desk-book" to="/console/book" aria-label={t("book")}>
                  <Plus size={18} />
                  {t("bookShort")}
                </Link>
              </>
            )}
          </header>
          <div className="desk-head">
            {heading}
            {backToToday}
            {pickDay}
            {toWeek}
          </div>
        </>
      ) : (
        <header className="desk-bar">
          {heading}
          {backToToday}
          {pickDay}
          {toWeek}
          {search}
          {queue && (
            <Link className="desk-queue" to="/console/queue">
              {t("queue")}
            </Link>
          )}
          <Link className="desk-book" to="/console/book">
            <Plus size={19} />
            {t("book")}
          </Link>
        </header>
      )}
      <Days date={date} lng={lng} swipe={phone} onPick={toDay} />

      {failed && <Notice tone="error">{failed}</Notice>}

      {state.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : state.status === "failed" ? (
        <EmptyState icon={Calendar} title={t("broken.title")} body={t("broken.body")}>
          <button type="button" className="account-change" onClick={() => reload()}>
            {t("tryAgain")}
          </button>
        </EmptyState>
      ) : !day.all.length ? (
        <NoVisits
          today={isToday}
          day={dayLong(noonOf(date), lng)}
          clinician={chosenName}
          onEveryone={() => go({ clinician: null })}
          queue={queue}
        />
      ) : (
        <div className="desk-cols">
          <section className="desk-list" aria-label={t("list")}>
            {isToday && !words && day.check.length > 0 && (
              <RippleButton
                className={`desk-ask${show === "check" ? " desk-ask-on" : ""}`}
                aria-pressed={show === "check"}
                onClick={() => go({ show: show === "check" ? null : "check", visit: null })}
              >
                <Clock size={20} />
                <span>
                  <b>{t("show.check")}</b>
                  {t("ask", { count: day.check.length })}
                </span>
                <ChevronRight size={18} />
              </RippleButton>
            )}
            {isToday && !words && (
              <div className="desk-tabs" role="group" aria-label={t("filters")}>
                {TABS.map((id) => (
                  <RippleButton
                    key={id}
                    className={`desk-tab${show === id ? " desk-tab-on" : ""}`}
                    aria-pressed={show === id}
                    onClick={() => go({ show: id === "due" ? null : id, visit: null })}
                  >
                    {t(`show.${id}`)} <span className="desk-count">{day[id].length}</span>
                  </RippleButton>
                ))}
              </div>
            )}
            {chosenName && !words && (
              <RippleButton
                className="desk-who"
                onClick={() => go({ clinician: null, visit: null })}
                aria-label={t("everyone", { name: chosenName })}
              >
                {chosenName}
                <Close size={14} />
              </RippleButton>
            )}
            {listed.length > 0 ? (
              <>
                <ul className="desk-cards" aria-label={t("list")}>
                  {pages.shown.map((visit) => (
                    <VisitCard
                      key={visit.appointmentId}
                      visit={visit}
                      name={named(visit)}
                      on={!phone && visit === selected}
                      next={isToday && !words && visit === day.next}
                      phone={phone}
                      onOpen={() =>
                        phone ? navigate(`/console/visits/${visit.appointmentId}?date=${date}`) : go({ visit: visit.appointmentId })
                      }
                      {...acts}
                    />
                  ))}
                </ul>
                {pages.pages > 1 && (
                  <Pager
                    first={pages.first}
                    last={pages.last}
                    total={pages.total}
                    page={pages.page}
                    pages={pages.pages}
                    onPrevious={pages.previous}
                    onNext={pages.next}
                  />
                )}
              </>
            ) : words ? (
              <EmptyState icon={Search} title={t("noMatch.title", { words })} body={t("noMatch.body")}>
                <Link className="account-change" to="/console/patients">
                  {t("noMatch.register")}
                </Link>
              </EmptyState>
            ) : (
              <NothingIn show={show} check={day.check.length} onCheck={() => go({ show: "check", visit: null })} />
            )}
          </section>

          {!phone && selected && (
            <aside className="desk-open" aria-label={t("open.label")}>
              <Statement
                key={selected.appointmentId}
                visit={selected}
                next={isToday && selected === day.next}
                name={named(selected)}
                date={date}
                {...acts}
              />
              <Facts visit={selected} lng={lng} />
            </aside>
          )}
        </div>
      )}

      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}

interface Acts {
  busy: string | null;
  today: boolean;
  onRecord: (visit: Appointment, action: "arrive" | "no-show") => void;
}

/** What a visit is waiting for, in a few words, with the chip colour that carries it. */
function useStanding() {
  const { t } = useTranslation("desk");
  return (visit: Appointment, isToday: boolean): { text: string; tone: string } | null => {
    if (visit.state === "DISRUPTED") return { text: t("standing.newTime"), tone: "awaiting" };
    const group: DeskGroup = groupOf(visit);
    if (group === "check") return { text: t("standing.check"), tone: "awaiting" };
    if (group === "due") {
      const late = isToday ? minutesLate(visit) : 0;
      return late > 0 ? { text: t("standing.late", { count: late }), tone: "awaiting" } : null;
    }
    const tone = group === "here" ? "confirmed" : visit.state.endsWith("CANCELLED") ? "cancelled" : "neutral";
    return { text: t(`state.${visit.state}`), tone };
  };
}

/** The days around the one shown, each its own tile. A phone swipes on through the weeks either side. */
function Days({ date, lng, swipe, onPick }: { date: string; lng: string; swipe: boolean; onPick: (date: string) => void }) {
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
 * One visit on a card of its own. The card opens the visit; what the desk
 * records about it is a button beside, not inside, so neither press is a miss
 * for the other. On a phone the next to arrive is the blue one.
 */
function VisitCard({
  visit,
  name,
  on,
  next,
  phone,
  onOpen,
  busy,
  today: isToday,
  onRecord,
}: { visit: Appointment; name: string; on: boolean; next: boolean; phone: boolean; onOpen: () => void } & Acts) {
  const { t } = useTranslation("desk");
  const { state: directory } = useStaffData();
  const { clinician, type } = joinDirectory(directory.status === "ready" ? directory.data : undefined, visit);
  const standing = useStanding()(visit, isToday);
  const group = groupOf(visit);
  const place = visit.sessionId ? t("place", { place: visit.position ?? "" }) : null;
  const arrives = isToday && group === "due";
  const look = [
    on && "desk-card-on",
    next && phone && "desk-card-next",
    group === "done" && "desk-card-done",
    arrives && "desk-card-arrives",
  ];
  const working = busy === visit.appointmentId || undefined;
  return (
    <li className={["desk-card", ...look].filter(Boolean).join(" ")}>
      <RippleButton className="desk-card-open" aria-current={on || undefined} onClick={onOpen}>
        <span className="desk-card-when">
          <b>{clock.time(visit.startAt)}</b>
          <span>{t("minutes", { count: minutesOf(visit) })}</span>
        </span>
        {(standing || (next && phone)) && (
          <span className={`desk-standing desk-standing-${standing?.tone ?? "next"}`}>{standing?.text ?? t("open.next")}</span>
        )}
        <span className="desk-card-name">{name}</span>
        <span className="desk-card-what">
          {(place ?? clinician) && <span>{place ?? doctor(clinician)}</span>}
          {type && <span>{type.name}</span>}
        </span>
      </RippleButton>
      {arrives && (
        <RippleButton
          className="desk-arrive"
          disabled={busy !== null}
          aria-busy={working}
          aria-label={t("arrivedNamed", { name })}
          onClick={() => onRecord(visit, "arrive")}
        >
          <Check size={18} />
          {t("arrived")}
        </RippleButton>
      )}
      {phone && group === "check" && (
        <div className="desk-answers">
          <RippleButton className="desk-answer desk-answer-yes" disabled={busy !== null} onClick={() => onRecord(visit, "arrive")}>
            <Check size={18} />
            {t("open.came")}
          </RippleButton>
          <RippleButton className="desk-answer" disabled={busy !== null} onClick={() => onRecord(visit, "no-show")}>
            {t("open.missed")}
          </RippleButton>
        </div>
      )}
    </li>
  );
}

/** One visit as the page's statement: who, when, with whom, and what the desk does about it. */
function Statement({
  visit,
  name,
  next,
  date,
  busy,
  today: isToday,
  onRecord,
}: { visit: Appointment; name: string; next: boolean; date: string } & Acts) {
  const { t } = useTranslation("desk");
  const { state: directory } = useStaffData();
  const { clinician, type } = joinDirectory(directory.status === "ready" ? directory.data : undefined, visit);
  const standing = useStanding()(visit, isToday);
  const group = groupOf(visit);
  const late = next && isToday ? minutesLate(visit) : 0;
  const tag = next ? (late ? t("open.nextLate", { count: late }) : t("open.next")) : (standing?.text ?? t("standing.due"));
  const waiting = busy !== null;
  return (
    <section className={"care-next desk-next"} aria-label={t("open.label")}>
      <p className="care-eyebrow">{tag.toUpperCase()}</p>
      <h2>{name}</h2>
      <p className="care-who">{t("open.when", { time: clock.time(visit.startAt), count: minutesOf(visit) })}</p>
      <p className="care-where">
        {[visit.sessionId ? t("place", { place: visit.position ?? "" }) : clinician && doctor(clinician), type?.name]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {group === "check" && <p className="care-reminder">{t("open.ask")}</p>}
      <div className="care-actions">
        {((isToday && group === "due") || group === "check") && (
          <RippleButton className="care-action care-action-main" disabled={waiting} onClick={() => onRecord(visit, "arrive")}>
            <Check size={19} />
            <b>{t(group === "check" ? "open.came" : "arrived")}</b>
          </RippleButton>
        )}
        {group === "check" && (
          <RippleButton className="care-action" disabled={waiting} onClick={() => onRecord(visit, "no-show")}>
            <b>{t("open.missed")}</b>
          </RippleButton>
        )}
        <Link className="care-action" to={`/console/visits/${visit.appointmentId}?date=${date}`}>
          <b>{t("open.visit")}</b>
        </Link>
      </div>
    </section>
  );
}

function Facts({ visit, lng }: { visit: Appointment; lng: string }) {
  const { t } = useTranslation("desk");
  const reminder = reminderAt(visit);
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

/** A day with nobody booked: what this page will hold, and how to fill it. */
function NoVisits({
  today: isToday,
  day,
  clinician,
  onEveryone,
  queue,
}: {
  today: boolean;
  day: string;
  clinician: string | null;
  onEveryone: () => void;
  queue: boolean;
}) {
  const { t } = useTranslation("desk");
  return (
    <EmptyState
      icon={Calendar}
      title={clinician ? t("none.clinician", { name: clinician }) : isToday ? t("none.today") : t("none.day", { day })}
      points={[
        { icon: Users, text: t("none.who") },
        { icon: Check, text: t("none.arrive") },
        { icon: Bell, text: t("none.check") },
      ]}
    >
      <span className="desk-empty-acts">
        {clinician ? (
          <button type="button" className="account-change" onClick={onEveryone}>
            {t("none.everyone")}
          </button>
        ) : (
          <Link className="account-change" to="/console/book">
            {t("book")}
          </Link>
        )}
        {queue && (
          <Link className="account-change" to="/console/queue">
            {t("queue")}
          </Link>
        )}
      </span>
    </EmptyState>
  );
}

/** A filter with nobody in it, on a day that has visits. */
function NothingIn({ show, check, onCheck }: { show: Show; check: number; onCheck: () => void }) {
  const { t } = useTranslation("desk");
  return (
    <EmptyState
      icon={show === "here" ? Users : Check}
      title={t(`empty.${show}`)}
      body={show === "due" && check > 0 ? t("empty.dueCheck", { count: check }) : t(`empty.${show}Body`)}
    >
      {show === "due" && check > 0 && (
        <button type="button" className="account-change" onClick={onCheck}>
          {t("empty.checkNow")}
        </button>
      )}
    </EmptyState>
  );
}
