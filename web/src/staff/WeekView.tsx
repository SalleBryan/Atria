/**
 * A week of visits (FR-STF-01): a calendar of days and hours on a laptop or a
 * tablet, a list day by day on a phone.
 *
 * The desk and a manager read their unit's week, an administrator every unit's
 * or one, and a clinician their own. Beside the calendar, how the week stands
 * and how full each clinician is; choosing one narrows the week to them. A
 * day's heading opens that day with the same unit and clinician, and the day
 * leads back here. The rules are in weekRules.ts.
 *
 * What the week comes to is a line, not a card (2026-12-26): nothing here is
 * the next thing to do, so nothing is solid blue.
 *
 * It is for reading: a visit opens on its own page, where the role's actions are.
 */

import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { startPolling } from "../api/network";
import { useSession } from "../auth/session";
import { RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { EmptyState } from "../components/EmptyState";
import { Building, Calendar, ChevronLeft, ChevronRight, Close, Search, User } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PageTop } from "../components/PageTop";
import { SelectMenu } from "../components/Pickers";
import { rank, SearchSuggest } from "../components/SearchSuggest";
import { Tabs } from "../components/Tabs";
import { type Tier, useTier } from "../layout/fit";
import { ACTIVE_STATES, type Appointment, type Clinician, clock, initials } from "../patient/data";
import { dayLong, dayShort } from "../patient/homeText";
import {
  can,
  doctor,
  fullName,
  isDate,
  joinDirectory,
  minutesOf,
  mondayOf,
  noonOf,
  patientName,
  readsOwnCalendar,
  roleOf,
  shiftDate,
  tally,
  useReminderAt,
  today,
  useSchedules,
  useStaffData,
} from "./data";
import { Days, REFRESH_MS, useStanding, VisitRow } from "./dayParts";
import { groupOf } from "./deskView";
import type { Tone } from "./labels";
import { RangeMenu } from "./RangeMenu";
import { daysOf, hoursOf, type Load, loadsOf, minuteOfDay, placeDay, toneOf } from "./weekRules";

/** How the calendar is drawn: an hour's height, the least a visit may have, and how many stand side by side. */
const SCALE: Record<Exclude<Tier, "mobile">, { hour: number; least: number; room: number }> = {
  desktop: { hour: 72, least: 24, room: 2 },
  // Fingers need more height than a mouse does.
  tablet: { hour: 96, least: 44, room: 2 },
};
/** Visits a phone lists for one day before it leads to the day itself. */
const DAY_CARDS = 6;
/** The week is nearly full from here: the bar changes colour, as on the manager's day. */
const NEARLY_FULL = 0.85;
const TONES: readonly Tone[] = ["booked", "confirmed", "awaiting", "neutral", "cancelled"];
/** The unit picker's first choice; also what the address says for it. */
const EVERY = "all";

type Show = "week" | "people";

export function WeekView() {
  const { t, i18n } = useTranslation(["week", "desk", "hospital"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state: session } = useSession();
  const { state: directory } = useStaffData();
  const reminderAt = useReminderAt();
  const [params, setParams] = useSearchParams();
  const here = useLocation();
  const navigate = useNavigate();
  const tier = useTier();
  const phone = tier === "mobile";
  const wide = tier === "desktop";
  const standing = useStanding();

  const me = session.status === "signed-in" ? session.me : undefined;
  const role = me ? roleOf(me) : "RECEPTIONIST";
  const own = readsOwnCalendar(role);
  const admin = role === "TENANT_ADMIN";
  const data = directory.status === "ready" ? directory.data : undefined;

  const anchor = isDate(params.get("date")) ? (params.get("date") as string) : today();
  const monday = mondayOf(anchor);
  const sunday = shiftDate(monday, 6);
  const thisWeek = monday === mondayOf(today());
  const asked = params.get("clinic");
  // A unit that is not there, from an old link, reads as every unit.
  const picked = asked && asked !== EVERY && (!data || data.clinics.some((c) => c.clinicId === asked)) ? asked : EVERY;
  const unitId = admin ? picked : (me?.clinicId ?? data?.clinics[0]?.clinicId);
  const chosen = own ? (me?.staffId ?? null) : params.get("clinician");

  const { state, reload } = useSchedules(
    !me
      ? undefined
      : own
        ? [`/clinicians/${me.staffId}/calendar?from=${monday}&to=${sunday}`]
        : // The whole week in one request, not one a day (NFR-PERF-01).
          unitId
          ? [`/clinics/${unitId}/day?from=${monday}&to=${sunday}`]
          : undefined,
  );
  // Read again while it is open, as the day is.
  useEffect(() => startPolling(() => reload(true), REFRESH_MS), [reload]);
  const schedule = state.status === "ready" ? state.data : undefined;
  // An old procedure request never had a time (ADR 0026), so it is on no day.
  const everyone = useMemo(() => (schedule?.appointments ?? []).filter((v) => v.state !== "REQUESTED"), [schedule]);
  const named = (visit: Appointment) => fullName(patientName(schedule?.patients ?? {}, visit), t("desk:patient"));

  const units = useMemo(() => (data?.clinics ?? []).filter((c) => unitId === EVERY || c.clinicId === unitId), [data, unitId]);
  // The unit's clinicians, and anyone else who appears on its week (a suspended one, say).
  const clinicians = useMemo(() => {
    const listed = (data?.clinicians ?? []).filter((c) =>
      own ? c.clinicianProfileId === me?.staffId : unitId === EVERY || c.clinicId === unitId,
    );
    const known = new Set(listed.map((c) => c.clinicianProfileId));
    const extra = [...new Set(everyone.map((v) => v.clinicianProfileId))]
      .filter((id): id is string => Boolean(id) && !known.has(id as string))
      .map((id) => ({ clinicianProfileId: id, clinicId: null, givenName: null, familyName: null }) as unknown as Clinician);
    return [...listed, ...extra];
  }, [data, everyone, unitId, own, me?.staffId]);
  const calledBy = (c: Clinician | undefined) => (c && (c.givenName || c.familyName) ? doctor(c) : t("clinician"));
  const chosenName = chosen ? calledBy(clinicians.find((c) => c.clinicianProfileId === chosen)) : null;

  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("week");
  const words = query.trim();
  const theirs = chosen ? everyone.filter((v) => v.clinicianProfileId === chosen) : everyone;
  const shown = words
    ? theirs.filter((v) => {
        const { clinician, type, clinic } = joinDirectory(data, v);
        return rank([named(v), v.reference, doctor(clinician, ""), type?.name ?? "", clinic?.name ?? ""].join(" "), words) > 0;
      })
    : theirs;
  const days = daysOf(monday, theirs, units, anchor);
  const loads = loadsOf(clinicians, everyone, data?.clinics ?? [], monday, calledBy);

  function go(next: Record<string, string | null>) {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value === null) merged.delete(key);
      else merged.set(key, value);
    }
    setParams(merged, { replace: true });
  }
  const toDate = (date: string | null) => go({ date: date === today() ? null : date });
  const pickPerson = (id: string | null) => {
    setQuery("");
    setShow("week");
    go({ clinician: id });
  };
  const dayAt = (date: string) =>
    `/console?date=${date}${admin && unitId !== EVERY ? `&clinic=${unitId}` : ""}${chosen && !own ? `&clinician=${chosen}` : ""}`;
  const ranges = (
    <RangeMenu range="week" date={anchor} clinic={admin && unitId !== EVERY ? unitId : null} clinician={own ? null : chosen} />
  );
  const open = (visit: Appointment) =>
    navigate(`/console/visits/${visit.appointmentId}?date=${clock.isoDate(visit.startAt)}`, {
      state: { from: `${here.pathname}${here.search}` },
    });

  /* ------------------------------------------------------------ the head */

  const last = noonOf(sunday);
  const first = noonOf(monday);
  const month = (date: Date) =>
    new Intl.DateTimeFormat(lng === "fr" ? "fr-FR" : "en-GB", { month: phone ? "short" : "long", timeZone: "Africa/Douala" }).format(date);
  const year = thisWeek || sunday.slice(0, 4) === today().slice(0, 4) ? "" : ` ${sunday.slice(0, 4)}`;
  const dates = t("title", {
    from: `${Number(monday.slice(8))}${month(first) === month(last) ? "" : ` ${month(first)}`}`,
    to: `${Number(sunday.slice(8))} ${month(last)}${year}`,
  });
  const figures = tally(theirs);
  const texts = theirs.filter((v) => ACTIVE_STATES.includes(v.state) && (reminderAt(v)?.getTime() ?? 0) > Date.now()).length;
  const said =
    theirs.length && !words
      ? [
          figures.booked ? t("booked", { count: figures.booked }) : t("nobodyLeft"),
          figures.booked && figures.cancelled ? t("cancelled", { count: figures.cancelled }) : "",
          // A phone's line has room for what the week is, not for what is still to be sent.
          texts && !phone ? t("reminders", { count: texts }) : "",
        ].filter(Boolean)
      : [];
  const search = (
    <SearchSuggest
      className="top-search"
      label={t("desk:search.label")}
      placeholder={t("desk:search.label")}
      value={query}
      onChange={(next) => {
        setQuery(next);
        setShow("week");
      }}
      groups={[
        {
          id: "clinicians",
          label: t("desk:search.clinicians"),
          icon: User,
          items: clinicians.map((c) => ({
            id: c.clinicianProfileId,
            label: calledBy(c),
            match: fullName(c),
            hint: t("desk:search.theirDay"),
            onPick: () => pickPerson(c.clinicianProfileId),
          })),
        },
      ]}
    />
  );
  const pick = <DatePickerMenu value={anchor} label={t("pick")} buttonClass="icon-button" align="end" onChange={toDate} />;
  const unitPick = admin && data && data.clinics.length > 0 && (
    <SelectMenu
      className="top-when"
      label={t("unit")}
      value={unitId ?? EVERY}
      width={300}
      options={[{ id: EVERY, label: t("everyUnit") }, ...data.clinics.map((c) => ({ id: c.clinicId, label: c.name }))]}
      onChange={(id) => {
        setQuery("");
        go({ clinic: id === EVERY ? null : id, clinician: null });
      }}
    />
  );
  const head = (
    <>
      <PageTop
        title={thisWeek ? t("thisWeek") : dates}
        wide
        under={
          phone ? (
            <>
              <div className="top-links">
                {(thisWeek || said.length > 0) && <p className="top-line">{[thisWeek && dates, ...said].filter(Boolean).join(", ")}</p>}
                <span className="top-ways">
                  {unitPick}
                  {!thisWeek && (
                    <RippleButton className="top-link" onClick={() => toDate(null)}>
                      {t("thisWeek")}
                    </RippleButton>
                  )}
                  {ranges}
                </span>
              </div>
            </>
          ) : (
            <>
              {thisWeek && <p className="top-line">{dates}</p>}
              <span className="wk-turn">
                <RippleButton className="icon-button" aria-label={t("desk:day.previousWeek")} onClick={() => toDate(shiftDate(anchor, -7))}>
                  <ChevronLeft size={20} />
                </RippleButton>
                <RippleButton className="icon-button" aria-label={t("desk:day.nextWeek")} onClick={() => toDate(shiftDate(anchor, 7))}>
                  <ChevronRight size={20} />
                </RippleButton>
              </span>
              {!thisWeek && (
                <RippleButton className="desk-today" onClick={() => toDate(null)}>
                  {t("thisWeek")}
                </RippleButton>
              )}
              {pick}
              {ranges}
              {unitPick}
            </>
          )
        }
        search={own ? undefined : { value: query, onChange: setQuery, label: t("desk:search.open"), field: search }}
        tools={phone && pick}
      />
      {phone && <Days date={anchor} lng={lng} swipe onPick={toDate} />}
    </>
  );

  /* ------------------------------------------------------------ the week */

  const everyoneAgain = (
    <button type="button" className="account-change" onClick={() => pickPerson(null)}>
      {t("desk:none.everyone")}
    </button>
  );
  const calendar = shown.length ? (
    phone ? (
      <DayByDay
        key={`${anchor}|${words}`}
        days={days}
        from={words ? monday : anchor}
        visits={shown}
        all={Boolean(words)}
        lng={lng}
        dayAt={dayAt}
        card={(visit, isToday) => {
          const { clinician, type, clinic } = joinDirectory(data, visit);
          const who = visit.sessionId ? t("desk:place", { place: visit.position ?? "" }) : own ? null : clinician && doctor(clinician);
          return (
            <VisitRow
              key={visit.appointmentId}
              visit={visit}
              name={named(visit)}
              // One clinician's week names them once, over the list.
              detail={unitId === EVERY ? [clinic?.name, who] : chosen && !own ? [type?.name] : [who, type?.name]}
              standing={
                admin && groupOf(visit) === "check" ? { text: t("hospital:day.unrecorded"), tone: "awaiting" } : standing(visit, isToday)
              }
              busy={null}
              onOpen={() => open(visit)}
            />
          );
        }}
      />
    ) : (
      <WeekGrid
        days={days}
        hours={hoursOf(units, shown)}
        scale={SCALE[wide ? "desktop" : "tablet"]}
        visits={shown}
        lng={lng}
        named={named}
        withWhom={(visit) => doctor(joinDirectory(data, visit).clinician, "")}
        dayAt={dayAt}
        onOpen={open}
      />
    )
  ) : words ? (
    <EmptyState icon={Search} title={t("noMatch", { words })} body={t("noMatchBody")}>
      <button type="button" className="account-change" onClick={() => setQuery("")}>
        {t("clear")}
      </button>
    </EmptyState>
  ) : chosenName && !own ? (
    <EmptyState icon={User} title={t("noneWith", { name: chosenName })} body={t("noneWithBody")}>
      {everyoneAgain}
    </EmptyState>
  ) : (
    <EmptyState icon={Calendar} title={t(own ? "noneOwn" : "none")} body={t(own ? "noneOwnBody" : "noneBody")}>
      {can(role, "appointment.create") && !own ? (
        <Link className="account-change" to="/console/book">
          {t("desk:book")}
        </Link>
      ) : own ? (
        <Link className="account-change" to="/console/availability">
          {t("hours")}
        </Link>
      ) : (
        <button type="button" className="account-change" onClick={() => toDate(shiftDate(anchor, 7))}>
          {t("next")}
        </button>
      )}
    </EmptyState>
  );

  const counts = said.length > 0 && (
    <ul className="day-counts" aria-label={t("glance")}>
      {said.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
  const people =
    directory.status === "failed" ? (
      <EmptyState icon={User} title={t("people.broken")} body={t("desk:broken.body")} />
    ) : own ? (
      <YourWeek load={loads[0]} />
    ) : (
      <People loads={loads} chosen={chosen} named={calledBy} everyUnit={unitId === EVERY} tabbed={!wide && !own} onPick={pickPerson} />
    );

  const newHospital = data && !data.clinics.length;
  return (
    <div className={`desk unit wk${admin ? " hospital" : ""}`}>
      {head}
      {newHospital ? (
        <EmptyState icon={Building} title={t("hospital:units.none")} body={t("newBody")}>
          {admin && (
            <Link className="account-change" to="/console/settings">
              {t("hospital:week.first")}
            </Link>
          )}
        </EmptyState>
      ) : state.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : state.status === "failed" ? (
        <EmptyState icon={Calendar} title={t("broken")} body={t("desk:broken.body")}>
          <button type="button" className="account-change" onClick={() => reload()}>
            {t("desk:tryAgain")}
          </button>
        </EmptyState>
      ) : wide ? (
        <div className={`wk-cols${everyone.length ? "" : " wk-cols-empty"}`}>
          <section className="wk-main" aria-label={t("calendar")}>
            {calendar}
          </section>
          {everyone.length > 0 && (
            <aside className="wk-side" aria-label={t("side")}>
              {counts}
              {people}
            </aside>
          )}
        </div>
      ) : (
        <div className="wk-stack">
          {!own && everyone.length > 0 && !words ? (
            <div className="day-parts">
              <Tabs
                label={t("desk:filters")}
                options={(["week", "people"] as const).map((id) => ({
                  id,
                  label: t(id === "people" ? "people.title" : phone ? "desk:list" : "calendar"),
                }))}
                value={show}
                onChange={setShow}
              />
              {!phone && counts}
            </div>
          ) : (
            !phone && counts
          )}
          {own && !phone && everyone.length > 0 && people}
          {chosenName && !own && show === "week" && (
            <RippleButton className="desk-who" onClick={() => pickPerson(null)} aria-label={t("desk:everyone", { name: chosenName })}>
              {chosenName}
              <Close size={14} />
            </RippleButton>
          )}
          <section className="wk-main" aria-label={t(show === "people" ? "people.title" : "calendar")}>
            {show === "people" ? people : calendar}
          </section>
          {/* On a phone the visits come first, and how full the week is after them. */}
          {own && phone && everyone.length > 0 && people}
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------- the calendar */

function WeekGrid({
  days,
  hours: { from, to },
  scale: { hour, least, room },
  visits,
  lng,
  named,
  withWhom,
  dayAt,
  onOpen,
}: {
  days: string[];
  hours: { from: number; to: number };
  scale: { hour: number; least: number; room: number };
  visits: Appointment[];
  lng: string;
  named: (visit: Appointment) => string;
  withWhom: (visit: Appointment) => string;
  dayAt: (date: string) => string;
  onOpen: (visit: Appointment) => void;
}) {
  const { t } = useTranslation(["week", "visitPage"]);
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const now = useNow();
  const topOf = (minutes: number) => ((minutes - from * 60) / 60) * hour;
  const nowTop = topOf(minuteOfDay(now));
  const tones = TONES.filter((tone) => visits.some((v) => toneOf(v) === tone));

  return (
    <>
      <div className="wk-grid" style={{ "--days": days.length, "--hour": `${hour}px`, "--hours": hours.length } as CSSProperties}>
        <span className="wk-corner" />
        {days.map((day) => {
          const booked = tally(visits.filter((v) => clock.isoDate(v.startAt) === day)).booked;
          const [weekday] = dayShort(noonOf(day), lng).split(/[\s.]/);
          return (
            <Link
              key={day}
              className={`wk-day${day === today() ? " wk-day-today" : ""}`}
              to={dayAt(day)}
              aria-label={t("openDay", { day: dayLong(noonOf(day), lng), visits: t("visits", { count: booked }) })}
              aria-current={day === today() ? "date" : undefined}
            >
              <span>
                {weekday} <b>{Number(day.slice(8))}</b>
              </span>
              <small>{booked ? t("visits", { count: booked }) : t("free")}</small>
            </Link>
          );
        })}
        <div className="wk-hours" aria-hidden="true">
          {hours.map((h) => (
            <span key={h}>{String(h).padStart(2, "0")}:00</span>
          ))}
        </div>
        {days.map((day) => {
          const { placed, rest } = placeDay(
            visits.filter((v) => clock.isoDate(v.startAt) === day),
            room,
            (least / hour) * 60,
          );
          const at = (lane: number, of: number) => ({
            left: `calc(${(lane / of) * 100}% + 2px)`,
            width: `calc(${100 / of}% - 4px)`,
          });
          return (
            <div key={day} className="wk-column" role="group" aria-label={dayLong(noonOf(day), lng)}>
              {placed.map(({ visit, lane, of }) => {
                const height = Math.max(least, (minutesOf(visit) / 60) * hour) - 2;
                const name = named(visit);
                const who = withWhom(visit);
                return (
                  <RippleButton
                    key={visit.appointmentId}
                    className={`wk-visit wk-visit-${toneOf(visit)}${height < 30 ? " wk-visit-line" : ""}${of > 1 ? " wk-visit-half" : ""}`}
                    style={{ ...at(lane, of), top: topOf(minuteOfDay(visit.startAt)), height }}
                    aria-label={[clock.time(visit.startAt), name, who, t(`visitPage:state.${visit.state}`, { defaultValue: visit.state })]
                      .filter(Boolean)
                      .join(", ")}
                    onClick={() => onOpen(visit)}
                  >
                    <b>{clock.time(visit.startAt)}</b>
                    <span>{name}</span>
                    {height >= 56 && who && <span className="wk-visit-who">{who}</span>}
                  </RippleButton>
                );
              })}
              {rest.map((more) => (
                <Link
                  key={more.from}
                  className="wk-visit wk-rest"
                  style={{
                    ...at(more.lane, more.of),
                    top: topOf(more.from),
                    height: Math.max(least, ((more.to - more.from) / 60) * hour) - 2,
                  }}
                  to={dayAt(day)}
                  aria-label={t("rest", { count: more.count, day: dayLong(noonOf(day), lng) })}
                >
                  <b>+{more.count}</b>
                </Link>
              ))}
              {day === today() && nowTop >= 0 && nowTop <= hours.length * hour && (
                <span className="wk-line" style={{ top: nowTop }} aria-hidden="true" />
              )}
            </div>
          );
        })}
      </div>
      <ul className="wk-legend" aria-label={t("colours")}>
        {tones.map((tone) => (
          <li key={tone}>
            <i className={`wk-visit-${tone}`} aria-hidden="true" />
            {t(`tone.${tone}`)}
          </li>
        ))}
      </ul>
    </>
  );
}

/** The time, moved on each minute, so the line across today keeps its place. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/* ------------------------------------------------------ the phone's list */

/** The days from the one chosen on, each with its first visits. Those before it wait behind one button. */
function DayByDay({
  days,
  from,
  visits,
  all,
  lng,
  dayAt,
  card,
}: {
  days: string[];
  from: string;
  visits: Appointment[];
  /** A search shows every match, not the first few. */
  all: boolean;
  lng: string;
  dayAt: (date: string) => string;
  card: (visit: Appointment, isToday: boolean) => ReactNode;
}) {
  const { t } = useTranslation(["week", "desk"]);
  const [whole, setWhole] = useState(false);
  const earlier = days.filter((day) => day < from);
  const before = tally(visits.filter((v) => clock.isoDate(v.startAt) < from)).booked;
  const listed = (whole ? days : days.filter((day) => day >= from)).map((day) => ({
    day,
    mine: visits.filter((v) => clock.isoDate(v.startAt) === day),
  }));
  return (
    <div className="wk-days">
      {!whole && earlier.length > 0 && (
        <RippleButton className="desk-who" onClick={() => setWhole(true)}>
          {t("earlier", { visits: t("visits", { count: before }) })}
        </RippleButton>
      )}
      {listed
        .filter(({ mine }) => mine.length || !all)
        .map(({ day, mine }) => {
          const cards = all ? mine : mine.slice(0, DAY_CARDS);
          return (
            <section key={day} aria-label={dayLong(noonOf(day), lng)}>
              <h2>
                <Link to={dayAt(day)}>
                  {day === today() ? t("desk:day.today", { day: dayShort(noonOf(day), lng) }) : dayShort(noonOf(day), lng)}
                </Link>
                <span>{mine.length ? t("visits", { count: tally(mine).booked }) : t("nobody")}</span>
              </h2>
              {cards.length > 0 && <ul className="desk-cards">{cards.map((visit) => card(visit, day === today()))}</ul>}
              {mine.length > cards.length && (
                <Link className="account-change wk-all" to={dayAt(day)}>
                  {t("wholeDay")}
                </Link>
              )}
            </section>
          );
        })}
    </div>
  );
}

/* -------------------------------------------------------- the clinicians */

/** How full the reader's own week is: they know their own name. */
function YourWeek({ load }: { load: Load | undefined }) {
  const { t } = useTranslation("week");
  if (!load) return null;
  const percent = load.share === null ? null : Math.round(load.share * 100);
  return (
    <section className="wk-yours" aria-label={t("people.yours")}>
      <h2>{t("people.yours")}</h2>
      <strong>{percent === null ? t("hoursBooked", { hours: (load.minutes / 60).toFixed(1).replace(".0", "") }) : `${percent}%`}</strong>
      <p>{t("people.basis")}</p>
      {percent !== null && <LoadBar share={load.share ?? 0} busy={load.visits > 0} name={t("people.yours")} />}
    </section>
  );
}

function LoadBar({ share, busy, name }: { share: number; busy: boolean; name: string }) {
  const percent = Math.min(100, Math.round(share * 100));
  return (
    <span className="unit-load" role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span className={share >= NEARLY_FULL ? "unit-load-full" : undefined} style={{ width: `${busy ? Math.max(2, percent) : 0}%` }} />
    </span>
  );
}

/** How full each clinician's week is. One narrows the week to them; pressed again, everyone is back. */
function People({
  loads,
  chosen,
  named,
  everyUnit,
  tabbed,
  onPick,
}: {
  loads: Load[];
  chosen: string | null;
  named: (c: Clinician) => string;
  everyUnit: boolean;
  /** The tab over it already says what this is. */
  tabbed: boolean;
  onPick: (id: string | null) => void;
}) {
  const { t } = useTranslation("week");
  const [idle, setIdle] = useState(false);
  const booked = loads.filter((l) => l.visits || l.clinician.clinicianProfileId === chosen);
  const free = loads.length - booked.length;
  if (!loads.length) return <EmptyState icon={User} title={t("people.none")} body={t("people.noneBody")} />;
  return (
    <section className="wk-people" aria-label={t("people.title")}>
      {!tabbed && <h2>{t("people.title")}</h2>}
      <p>{t("people.basis")}</p>
      <ul className="unit-doctors">
        {(idle ? loads : booked).map((load) => {
          const id = load.clinician.clinicianProfileId;
          const name = named(load.clinician);
          const percent = load.share === null ? null : Math.round(load.share * 100);
          const inside = (
            <>
              <span className="unit-face" aria-hidden="true">
                {initials(load.clinician.givenName, load.clinician.familyName) || <User size={20} />}
              </span>
              <span className="unit-doctor-name">
                <b>{name}</b>
                <span>{everyUnit ? load.unit?.name : load.clinician.specialty}</span>
              </span>
              <span className="unit-doctor-day">
                <span>{load.visits ? t("visits", { count: load.visits }) : t("nobody")}</span>
                <b>{percent === null ? t("hoursBooked", { hours: (load.minutes / 60).toFixed(1).replace(".0", "") }) : `${percent}%`}</b>
              </span>
              {percent !== null && <LoadBar share={load.share ?? 0} busy={load.visits > 0} name={t("people.load", { name })} />}
            </>
          );
          return (
            <li key={id}>
              <RippleButton
                className={`unit-doctor${id === chosen ? " unit-doctor-on" : ""}${load.visits ? "" : " unit-doctor-off"}`}
                aria-pressed={id === chosen}
                onClick={() => onPick(id === chosen ? null : id)}
              >
                {inside}
              </RippleButton>
            </li>
          );
        })}
      </ul>
      {free > 0 && !idle && (
        <RippleButton className="desk-who" onClick={() => setIdle(true)}>
          {t("people.free", { count: free })}
        </RippleButton>
      )}
    </section>
  );
}
