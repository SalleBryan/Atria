/**
 * The month and the year of a schedule (FR-VIS-09, ADR 0008): a calendar whose
 * days are shaded by how full they are, and twelve small ones side by side. A
 * day opens the day and a month the month, with the same unit and clinician.
 *
 * The desk and a manager read their unit's, an administrator every unit's or
 * one, and a clinician their own. What comes back is counts: nobody is named
 * here. How full a day is, is the time booked out of the unit's opening hours,
 * as on the week. The rules are in densityRules.ts.
 */

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";

import { api, type Me } from "../api/client";
import { useSession } from "../auth/session";
import { useCalendarWords } from "../components/calendarWords";
import { RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { EmptyState } from "../components/EmptyState";
import { Building, Calendar, ChevronLeft, ChevronRight, User } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PageTop } from "../components/PageTop";
import { SelectMenu } from "../components/Pickers";
import { useTier } from "../layout/fit";
import { can, doctor, isDate, noonOf, readsOwnCalendar, roleOf, today, useStaffData } from "./data";
import { OpenRow } from "./dayParts";
import {
  addUp,
  blanksBefore,
  type DayCount,
  fewAtOnce,
  levelOf,
  monthsOf,
  moved,
  scheduleAt,
  shareOf,
  spanOf,
  totalsOf,
} from "./densityRules";
import { RangeMenu } from "./RangeMenu";

/** The pickers' first choice; also what the address says for it. */
const EVERY = "all";
/** Units asked about at the same moment, so a large hospital's year does not wake a function for each at once (NFR-PERF-01). */
const AT_ONCE = 4;

export const MonthView = () => <LongView range="month" />;
export const YearView = () => <LongView range="year" />;

type Counts = { status: "loading" | "failed" } | { status: "ready"; days: DayCount[] };

/** The days over a span, added up where more than one unit is asked for. */
function useDayCounts(urls: string[] | undefined) {
  const key = urls?.join("|");
  const [read, setRead] = useState<{ key: string; state: Counts } | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!key) return;
    let live = true;
    fewAtOnce(key.split("|"), AT_ONCE, (url) => api<{ days: DayCount[] }>(url))
      .then((parts) => live && setRead({ key, state: { status: "ready", days: addUp(parts.map((p) => p.days)) } }))
      .catch(() => live && setRead({ key, state: { status: "failed" } }));
    return () => {
      live = false;
    };
  }, [key, again]);
  const reload = useCallback(() => {
    setRead(null);
    setAgain((n) => n + 1);
  }, []);
  const state: Counts = read && read.key === key ? read.state : { status: "loading" };
  return { state, reload };
}

function LongView({ range }: { range: "month" | "year" }) {
  const { state } = useSession();
  return state.status === "signed-in" ? <Long me={state.me} range={range} /> : null;
}

function Long({ me, range }: { me: Me; range: "month" | "year" }) {
  const { t } = useTranslation(["months", "week", "desk", "hospital"]);
  const { months, short } = useCalendarWords();
  const { state: directory } = useStaffData();
  const [params, setParams] = useSearchParams();
  const phone = useTier() === "mobile";

  const role = roleOf(me);
  const own = readsOwnCalendar(role);
  const admin = role === "TENANT_ADMIN";
  const data = directory.status === "ready" ? directory.data : undefined;

  const anchor = isDate(params.get("date")) ? (params.get("date") as string) : today();
  const { from, to } = spanOf(range, anchor);
  const current = from <= today() && today() <= to;
  const asked = params.get("clinic");
  // A unit or a clinician that is not there, from an old link, reads as every one.
  const picked = asked && data?.clinics.some((c) => c.clinicId === asked) ? asked : EVERY;
  const unitId = admin ? picked : (me.clinicId ?? data?.clinics[0]?.clinicId);
  const chosen = own ? null : params.get("clinician");
  const clinicians = (data?.clinicians ?? []).filter((c) => unitId === EVERY || c.clinicId === unitId);

  const span = `from=${from}&to=${to}`;
  const who = own ? me.staffId : chosen;
  const units = unitId === EVERY ? (data?.clinics.map((c) => c.clinicId) ?? []) : unitId ? [unitId] : [];
  const { state, reload } = useDayCounts(
    who ? [`/clinicians/${who}/days?${span}`] : units.length ? units.map((id) => `/clinics/${id}/days?${span}`) : undefined,
  );
  const days = state.status === "ready" ? state.days : [];
  const totals = totalsOf(days);

  function go(next: Record<string, string | null>) {
    const merged = new URLSearchParams(params);
    for (const [name, value] of Object.entries(next)) {
      if (value === null) merged.delete(name);
      else merged.set(name, value);
    }
    setParams(merged, { replace: true });
  }
  const toDate = (date: string | null) => go({ date: date && !(spanOf(range, date).from === spanOf(range, today()).from) ? date : null });
  const at = { clinic: admin && unitId !== EVERY ? unitId : null, clinician: chosen };

  /* ------------------------------------------------------------ the head */

  const nameOf = (first: string) => months[Number(first.slice(5, 7)) - 1] as string;
  const title = range === "month" ? `${nameOf(from)} ${from.slice(0, 4)}` : from.slice(0, 4);
  const back = current ? null : (
    <RippleButton className={phone ? "top-link" : "desk-today"} onClick={() => toDate(null)}>
      {t(`${range}.back`)}
    </RippleButton>
  );
  // A date with nothing chosen is today; a past or later month opens on its first day.
  const ranges = <RangeMenu range={range} date={current ? today() : anchor} {...at} />;
  const unitPick = admin && data && data.clinics.length > 0 && (
    <SelectMenu
      className="top-when"
      label={t("week:unit")}
      value={unitId ?? EVERY}
      width={300}
      options={[{ id: EVERY, label: t("week:everyUnit") }, ...data.clinics.map((c) => ({ id: c.clinicId, label: c.name }))]}
      onChange={(id) => go({ clinic: id === EVERY ? null : id, clinician: null })}
    />
  );
  const doctorPick = !own && clinicians.length > 0 && (
    <SelectMenu
      className="top-when"
      label={t("week:clinician")}
      value={chosen ?? EVERY}
      width={300}
      searchable={clinicians.length > 8}
      placeholder={t("week:clinician")}
      options={[
        { id: EVERY, label: t("everyDoctor") },
        ...clinicians.map((c) => ({ id: c.clinicianProfileId, label: doctor(c), hint: c.specialty ?? undefined })),
      ]}
      onChange={(id) => go({ clinician: id === EVERY ? null : id })}
    />
  );
  const pick = <DatePickerMenu value={anchor} label={t(`${range}.pick`)} buttonClass="icon-button" align="end" onChange={toDate} />;
  const turn = (
    <span className="wk-turn">
      <RippleButton className="icon-button" aria-label={t(`${range}.previous`)} onClick={() => toDate(moved(range, from, -1))}>
        <ChevronLeft size={20} />
      </RippleButton>
      <RippleButton className="icon-button" aria-label={t(`${range}.next`)} onClick={() => toDate(moved(range, from, 1))}>
        <ChevronRight size={20} />
      </RippleButton>
    </span>
  );
  const head = (
    <PageTop
      title={title}
      wide
      under={
        phone ? (
          <div className="top-links">
            <span className="top-ways">
              {ranges}
              {unitPick}
              {doctorPick}
              {back}
            </span>
          </div>
        ) : (
          <>
            {turn}
            {back}
            {pick}
            {ranges}
            {unitPick}
            {doctorPick}
          </>
        )
      }
      tools={
        phone && (
          <>
            {turn}
            {pick}
          </>
        )
      }
    />
  );

  /* ------------------------------------------------- what stands beside it */

  const percent = totals.share === null ? null : Math.round(totals.share * 100);
  const beside = (
    <aside className="mo-side" aria-label={t(`${range}.glance`)}>
      <ul className="day-counts">
        <li>{t("week:booked", { count: totals.booked })}</li>
        {totals.cancelled > 0 && <li>{t("week:cancelled", { count: totals.cancelled })}</li>}
      </ul>
      {percent !== null && (
        <section className="wk-yours" aria-label={t(`${range}.full`)}>
          <h2>{t(`${range}.full`)}</h2>
          <strong>{percent}%</strong>
          <p>{t("basis")}</p>
          <span
            className="unit-load"
            role="meter"
            aria-label={t(`${range}.full`)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, percent)}
          >
            <span style={{ width: `${totals.booked ? Math.min(100, Math.max(2, percent)) : 0}%` }} />
          </span>
        </section>
      )}
      {totals.busiest && (
        <ul className="mo-busiest">
          <OpenRow
            mark={<Calendar size={20} />}
            plain
            title={t("busiest", { day: short(noonOf(totals.busiest.date)) })}
            body={t("week:visits", { count: totals.busiest.booked })}
            to={scheduleAt("day", { date: totals.busiest.date, ...at })}
          />
        </ul>
      )}
    </aside>
  );

  const chosenOne = clinicians.find((c) => c.clinicianProfileId === chosen);
  const empty = (
    <EmptyState
      icon={own || chosen ? User : Calendar}
      title={
        own
          ? t(`${range}.noneOwn`)
          : chosen
            ? t(`${range}.noneWith`, { name: chosenOne ? doctor(chosenOne) : t("week:clinician") })
            : t(`${range}.none`)
      }
      body={t(own ? "week:noneOwnBody" : "noneBody")}
    >
      {own ? (
        <Link className="account-change" to="/console/availability">
          {t("week:hours")}
        </Link>
      ) : chosen ? (
        <button type="button" className="account-change" onClick={() => go({ clinician: null })}>
          {t("desk:none.everyone")}
        </button>
      ) : can(role, "appointment.create") ? (
        <Link className="account-change" to="/console/book">
          {t("desk:book")}
        </Link>
      ) : (
        !current && (
          <button type="button" className="account-change" onClick={() => toDate(null)}>
            {t(`${range}.back`)}
          </button>
        )
      )}
    </EmptyState>
  );

  return (
    <div className={`desk unit wk mo${admin ? " hospital" : ""}`}>
      {head}
      {data && !data.clinics.length ? (
        <EmptyState icon={Building} title={t("hospital:units.none")} body={t("newBody")}>
          {admin && (
            <Link className="account-change" to="/console/settings">
              {t("hospital:week.first")}
            </Link>
          )}
        </EmptyState>
      ) : state.status === "failed" || directory.status === "failed" ? (
        <EmptyState icon={Calendar} title={t(`${range}.broken`)} body={t("desk:broken.body")}>
          <button type="button" className="account-change" onClick={reload}>
            {t("desk:tryAgain")}
          </button>
        </EmptyState>
      ) : state.status === "loading" ? (
        <LoadingPane label={t(`${range}.loading`)} />
      ) : !totals.booked && !totals.cancelled ? (
        empty
      ) : (
        <div className="mo-cols">
          <section className="mo-main" aria-label={title}>
            {range === "month" ? (
              <Month days={days} dayAt={(date) => scheduleAt("day", { date, ...at })} />
            ) : (
              <ul className="mo-year">
                {monthsOf(days).map((month) => (
                  <Twelfth
                    key={month.first}
                    name={nameOf(month.first)}
                    days={month.days}
                    to={scheduleAt("month", { date: spanOf("month", today()).from === month.first ? today() : month.first, ...at })}
                  />
                ))}
              </ul>
            )}
            <Legend />
          </section>
          {beside}
        </div>
      )}
    </div>
  );
}

/** "38% full", or nothing where there were no hours to fill. */
function useFull() {
  const { t } = useTranslation("months");
  return (day: Pick<DayCount, "minutes" | "openMinutes">) => {
    const share = shareOf(day);
    return share === null ? "" : t("full", { percent: Math.round(share * 100) });
  };
}

function Month({ days, dayAt }: { days: readonly DayCount[]; dayAt: (date: string) => string }) {
  const { t } = useTranslation(["months", "week"]);
  const { weekdays, letters, long } = useCalendarWords();
  const full = useFull();
  const phone = useTier() === "mobile";
  return (
    <div className="mo-grid">
      {weekdays.map((name, i) => (
        <span key={name} className="mo-weekday" aria-hidden="true">
          {phone ? letters[i] : name}
        </span>
      ))}
      {Array.from({ length: blanksBefore((days[0] as DayCount).date) }, (_, i) => (
        <span key={i} aria-hidden="true" />
      ))}
      {days.map((day) => {
        const closed = !day.openMinutes;
        const says = day.booked ? t("week:visits", { count: day.booked }) : t(closed ? "closed" : "week:free");
        return (
          <Link
            key={day.date}
            className={`mo-day mo-${levelOf(day)}${closed && !day.booked ? " mo-closed" : ""}`}
            to={dayAt(day.date)}
            aria-current={day.date === today() ? "date" : undefined}
            aria-label={t("openDay", { day: long(noonOf(day.date)), says: [says, day.booked ? full(day) : ""].filter(Boolean).join(", ") })}
          >
            <span className="mo-date">{Number(day.date.slice(8))}</span>
            {day.booked > 0 ? (
              <>
                <b>{phone ? day.booked : says}</b>
                <small>{full(day)}</small>
              </>
            ) : (
              closed && <small>{says}</small>
            )}
          </Link>
        );
      })}
    </div>
  );
}

/** One month of the year: its name, what it came to, and its days as shaded squares. */
function Twelfth({ name, days, to }: { name: string; days: readonly DayCount[]; to: string }) {
  const { t } = useTranslation(["months", "week"]);
  const full = useFull();
  const totals = totalsOf(days);
  const says = totals.booked ? t("week:visits", { count: totals.booked }) : t("week:free");
  const minutes = days.reduce((sum, d) => sum + d.minutes, 0);
  const openMinutes = days.reduce((sum, d) => sum + d.openMinutes, 0);
  const share = totals.booked ? full({ minutes, openMinutes }) : "";
  return (
    <li>
      <Link className="mo-month" to={to} aria-label={t("openMonth", { month: name, says: [says, share].filter(Boolean).join(", ") })}>
        <b>{name}</b>
        <span className="mo-says">
          <span>{says}</span>
          {share && <span>{share}</span>}
        </span>
        <span className="mo-squares" aria-hidden="true">
          {days.map((day, i) => (
            <i
              key={day.date}
              className={`mo-${levelOf(day)}${day.date === today() ? " mo-now" : ""}`}
              style={i ? undefined : { gridColumnStart: blanksBefore(day.date) + 1 }}
            />
          ))}
        </span>
      </Link>
    </li>
  );
}

function Legend() {
  const { t } = useTranslation("months");
  return (
    <ul className="wk-legend mo-legend" aria-label={t("legend.title")}>
      {([0, 1, 2, 3, 4] as const).map((level) => (
        <li key={level}>
          <i className={`mo-${level}`} aria-hidden="true" />
          {t(`legend.${level}`)}
        </li>
      ))}
    </ul>
  );
}
