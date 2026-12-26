/**
 * The unit's doctors on a day: who works, when, and how full each day is
 * (FR-STF-08). For the front desk and the unit manager.
 *
 * Each doctor is a card of their own with their day drawn on it, all to the
 * same hours, so a gap in the unit shows as a gap on the page. How many work
 * is a line under the page's name. The doctor chosen opens beside the list on
 * a wide screen, and on a sheet of their own on the rest, with what can be done
 * from here: book with them, or see their day. The rules are in rosterView.ts
 * and tested.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import type { Me } from "../api/client";
import { useSession } from "../auth/session";
import { RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { EmptyState } from "../components/EmptyState";
import { Calendar, Plus, Search, Stethoscope } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { PageTop } from "../components/PageTop";
import { rank } from "../components/SearchSuggest";
import { Tabs } from "../components/Tabs";
import { useTier } from "../layout/fit";
import { clock, initials } from "../patient/data";
import { dayLong, dayShort } from "../patient/homeText";
import { can, clinicianBooks, doctor, isDate, noonOf, roleOf, shiftDate, today, useStaffData } from "./data";
import { Days, SAID } from "./dayParts";
import { Broken, Sheet } from "./people";
import {
  awayAllDay,
  hoursOn,
  NEARLY_FULL,
  placeOf,
  type Roster,
  type RosterRow,
  type Show,
  sortRoster,
  spanOf,
  STATUS_TONE,
  summaryOf,
} from "./rosterView";
import { useLive } from "./useLive";
import { toMinutes } from "./weekRules";

const SHOWS: readonly Show[] = ["all", "working", "away"];
/** From this many doctors a search is worth its place. */
const SEARCH_FROM = 6;

type Span = { from: number; to: number };

export function RosterPage() {
  const { state } = useSession();
  if (state.status !== "signed-in") return null;
  const role = roleOf(state.me);
  if (role === "CLINICIAN" || role === "TENANT_ADMIN" || !state.me.clinicId) return <Navigate to="/console" replace />;
  return <UnitRoster me={state.me} clinicId={state.me.clinicId} />;
}

/** Minutes as hours and minutes, "7 h 30". */
function useSpell() {
  const { t } = useTranslation("roster");
  return (minutes: number) => {
    const [h, m] = [Math.floor(minutes / 60), minutes % 60];
    if (!h) return t("time.minutes", { m });
    return m ? t("time.both", { h, m: String(m).padStart(2, "0") }) : t("time.hours", { h });
  };
}

/** A doctor's status, hours and time off in the page's words. */
function useWords(date: string) {
  const { t } = useTranslation("roster");
  return {
    status: (row: RosterRow) => t(row.status === "SCHEDULED" && date < today() ? "status.WORKED" : `status.${row.status}`),
    hours: (row: RosterRow) =>
      awayAllDay(row) || !row.startsAt ? t("card.notWorking") : t("card.hours", { from: row.startsAt, to: row.endsAt }),
    off: (row: RosterRow) =>
      row.timeOff.map((off) =>
        t(off.startTime ? "off.part" : "off.day", {
          kind: t(`off.kind.${off.kind}`, { defaultValue: t("off.kind.UNAVAILABLE") }),
          from: off.startTime,
          to: off.endTime,
        }),
      ),
  };
}

function UnitRoster({ me, clinicId }: { me: Me; clinicId: string }) {
  const { t, i18n } = useTranslation(["roster", "desk", "people"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const tier = useTier();
  const phone = tier === "mobile";
  const wide = tier === "desktop";
  const { state: directory } = useStaffData();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const date = isDate(params.get("date")) ? (params.get("date") as string) : today();
  const isToday = date === today();
  const go = (changes: Record<string, string | null>) =>
    setParams(
      (was) => {
        const next = new URLSearchParams(was);
        for (const [name, value] of Object.entries(changes)) {
          if (value === null) next.delete(name);
          else next.set(name, value);
        }
        return next;
      },
      { replace: true },
    );
  const toDay = (day: string | null) => go({ date: !day || day === today() ? null : day });

  const { live, again } = useLive<Roster>(`/clinics/${encodeURIComponent(clinicId)}/roster?date=${date}`);
  const rows = live.status === "ready" ? live.data.clinicians : [];
  const sorted = sortRoster(rows);
  const asked = params.get("show") as Show | null;
  const show: Show = asked && SHOWS.includes(asked) ? asked : "all";
  const words = query.trim();
  const listed = words ? rows.filter((r) => rank(`${doctor(r)} ${r.specialty ?? ""}`, words) > 0) : sorted[show];
  const pages = usePages(listed, PAGE_ROWS, `${date}|${show}|${words}`);
  const picked = listed.find((r) => r.clinicianProfileId === params.get("who"));
  const chosen = picked ?? (wide ? listed[0] : undefined);
  const span = spanOf(rows);
  const summary = summaryOf(rows, isToday);
  const nobody = live.status === "ready" && rows.length > 0 && summary.kind === "nobody";
  const books =
    can(roleOf(me), "appointment.create") &&
    directory.status === "ready" &&
    clinicianBooks(directory.data.types, clinicId) &&
    date >= today();

  const pickDay = <DatePickerMenu value={date} label={t("desk:day.pick")} buttonClass="icon-button" align="end" onChange={toDay} />;
  const line = live.status === "ready" && rows.length > 0 && !nobody && (
    <p className="top-line">
      {summary.kind === "next"
        ? t("sum.next", { name: doctor(summary.row), at: summary.row.startsAt })
        : t(`sum.${summary.kind === "day" && date < today() ? "past" : summary.kind}`, {
            count: "count" in summary ? summary.count : 0,
            of: "of" in summary ? summary.of : 0,
          })}
    </p>
  );

  const card = (row: RosterRow) => (
    <DoctorCard
      key={row.clinicianProfileId}
      row={row}
      date={date}
      span={span}
      now={isToday}
      chosen={row === chosen}
      wide={wide}
      onPick={() => go({ who: row.clinicianProfileId })}
    />
  );
  const details = chosen && <DoctorDetails row={chosen} date={date} books={books} />;

  return (
    <div className="desk rs">
      <PageTop
        title={t("title")}
        wide={!!line}
        under={
          phone ? (
            (line || !isToday) && (
              <div className="top-links">
                {line}
                {!isToday && (
                  <RippleButton className="top-link" onClick={() => toDay(null)}>
                    {t("desk:day.back")}
                  </RippleButton>
                )}
              </div>
            )
          ) : (
            <>
              {line}
              {!isToday && (
                <RippleButton className="desk-today" onClick={() => toDay(null)}>
                  {t("desk:day.back")}
                </RippleButton>
              )}
              {pickDay}
            </>
          )
        }
        search={rows.length >= SEARCH_FROM ? { value: query, onChange: setQuery, label: t("search") } : undefined}
        tools={phone && pickDay}
      />
      <Days date={date} lng={lng} swipe={phone} onPick={toDay} />

      {live.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : live.status === "failed" ? (
        <Broken icon={Stethoscope} title={t("broken")} again={again} />
      ) : !rows.length ? (
        <EmptyState icon={Stethoscope} title={t("none.title")} body={t("none.body")} />
      ) : nobody && !words && show !== "away" ? (
        <EmptyState
          icon={Calendar}
          title={t(date < today() ? "nobody.past" : "nobody.title", { day: dayLong(noonOf(date), lng) })}
          body={t("nobody.body", { count: rows.length })}
        >
          <button type="button" className="account-change" onClick={() => toDay(shiftDate(date, 1))}>
            {t("nobody.next", { day: dayShort(noonOf(shiftDate(date, 1)), lng) })}
          </button>
          <button type="button" className="account-change rs-quiet" onClick={() => go({ show: "away" })}>
            {t("nobody.who")}
          </button>
        </EmptyState>
      ) : (
        <div className="desk-cols">
          <section className="desk-list" aria-label={t("list")}>
            {!words && (sorted.away.length > 0 || show !== "all") && (
              <Tabs
                label={t("desk:filters")}
                options={SHOWS.map((id) => ({ id, label: t(`show.${id}`), count: sorted[id].length }))}
                value={show}
                onChange={(id) => go({ show: id === "all" ? null : id, who: null })}
              />
            )}
            {listed.length ? (
              <>
                {!phone && span && show !== "away" && <Hours span={span} />}
                <ul className="rs-cards">{pages.shown.map(card)}</ul>
                {pages.pages > 1 && <Pager {...pages} onPrevious={pages.previous} onNext={pages.next} noun={t("noun")} />}
              </>
            ) : words ? (
              <EmptyState icon={Search} title={t("noMatch.title", { words })} body={t("noMatch.body")}>
                <button type="button" className="account-change" onClick={() => setQuery("")}>
                  {t("noMatch.all")}
                </button>
              </EmptyState>
            ) : (
              <EmptyState icon={Stethoscope} title={t(`empty.${show}`)} body={t(`empty.${show}Body`)}>
                <button type="button" className="account-change" onClick={() => go({ show: null })}>
                  {t("noMatch.all")}
                </button>
              </EmptyState>
            )}
          </section>
          {wide && details && <aside className="desk-open">{details}</aside>}
        </div>
      )}
      {!wide && chosen && (
        <Sheet
          title={doctor(chosen)}
          lede={chosen.specialty ?? undefined}
          icon={Stethoscope}
          onClose={() => go({ who: null })}
          foot={<DoctorActions row={chosen} date={date} books={books} sheet />}
        >
          <DoctorFacts row={chosen} date={date} whole />
        </Sheet>
      )}
    </div>
  );
}

/** The hours over the doctors' days, on the same scale as their bars. */
function Hours({ span }: { span: Span }) {
  return (
    <div className="rs-hours" aria-hidden="true">
      <span className="rs-lane-room">
        {hoursOn(span).map((at) => (
          <span key={at} style={{ left: `${((at - span.from) / (span.to - span.from)) * 100}%` }}>
            {String(at / 60).padStart(2, "0")}:00
          </span>
        ))}
      </span>
    </div>
  );
}

/** One doctor's day: the hours worked, the time taken out of them, and now. The card says the same in words. */
function Lane({ row, span, now }: { row: RosterRow; span: Span; now: boolean }) {
  const at = toMinutes(clock.time(new Date()));
  const works = !awayAllDay(row) && row.startsAt && row.endsAt ? placeOf(span, toMinutes(row.startsAt), toMinutes(row.endsAt)) : null;
  const place = (where: { left: number; width: number }) => ({ left: `${where.left}%`, width: `${where.width}%` });
  return (
    <span className="rs-lane" aria-hidden="true">
      {works && <span className="rs-works" style={place(works)} />}
      {works &&
        row.timeOff.map((off) => {
          const part = off.startTime && off.endTime ? placeOf(span, toMinutes(off.startTime), toMinutes(off.endTime)) : null;
          return part && <span key={off.startTime} className="rs-off" style={place(part)} />;
        })}
      {now && at > span.from && at < span.to && (
        <span className="rs-at" style={{ left: `${((at - span.from) / (span.to - span.from)) * 100}%` }} />
      )}
    </span>
  );
}

function DoctorCard({
  row,
  date,
  span,
  now,
  chosen,
  wide,
  onPick,
}: {
  row: RosterRow;
  date: string;
  span: Span | null;
  now: boolean;
  chosen: boolean;
  wide: boolean;
  onPick: () => void;
}) {
  const { t } = useTranslation("roster");
  const words = useWords(date);
  const away = awayAllDay(row);
  const load = row.load === null ? null : Math.min(1, row.load);
  return (
    <li>
      <RippleButton
        className={`rs-card${chosen ? " rs-card-on" : ""}${away ? " rs-card-away" : ""}`}
        aria-pressed={wide ? chosen : undefined}
        aria-haspopup={wide ? undefined : "dialog"}
        onClick={onPick}
      >
        <span className="unit-face" aria-hidden="true">
          {initials(row.givenName, row.familyName) || "?"}
        </span>
        <span className="rs-who">
          <b>{doctor(row)}</b>
          <span>{row.specialty}</span>
          <strong className={SAID[STATUS_TONE[row.status]]}>{words.status(row)}</strong>
        </span>
        <span className="rs-day">
          <span className="rs-when">
            <b>{words.hours(row)}</b>
            {words.off(row).map((off) => (
              <span key={off}>{off}</span>
            ))}
          </span>
          {!away && span && <Lane row={row} span={span} now={now} />}
        </span>
        <span className="rs-load">
          {(!away || row.visits > 0) && (
            <span className="rs-load-words">
              <b>{t("card.visits", { count: row.visits })}</b>
              {load !== null && (
                <span className={load >= NEARLY_FULL ? "said-wait" : undefined}>{t("card.full", { share: Math.round(load * 100) })}</span>
              )}
            </span>
          )}
          {load !== null && (
            <span
              className="unit-load"
              role="meter"
              aria-label={t("card.load", { name: doctor(row) })}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(load * 100)}
            >
              <span className={load >= NEARLY_FULL ? "unit-load-full" : undefined} style={{ width: `${Math.round(load * 100)}%` }} />
            </span>
          )}
        </span>
      </RippleButton>
    </li>
  );
}

function DoctorActions({ row, date, books, sheet = false }: { row: RosterRow; date: string; books: boolean; sheet?: boolean }) {
  const { t } = useTranslation("roster");
  const id = encodeURIComponent(row.clinicianProfileId);
  const look = (main: boolean) =>
    sheet ? `people-pill${main ? " people-pill-main" : ""}` : `care-action${main ? " care-action-main" : ""}`;
  return (
    <>
      {books && (
        <Link className={look(true)} to={`/console/book?clinician=${id}`}>
          <Plus size={18} />
          <b>{t("do.book")}</b>
        </Link>
      )}
      <Link className={look(!books)} to={`/console?date=${date}&clinician=${id}`}>
        <b>{t("do.day")}</b>
      </Link>
    </>
  );
}

/** What the card beside it has not said: with `whole`, the status and hours too. */
function DoctorFacts({ row, date, whole = false }: { row: RosterRow; date: string; whole?: boolean }) {
  const { t } = useTranslation("roster");
  const words = useWords(date);
  const spell = useSpell();
  const away = awayAllDay(row);
  const off = words.off(row);
  const free = row.workingMinutes - row.bookedMinutes;
  const facts: [string, string][] = [
    ...(whole
      ? [[t("facts.status"), words.status(row)] as [string, string], [t("facts.hours"), words.hours(row)] as [string, string]]
      : []),
    ...(off.length ? [[t("facts.off"), off.join(", ")] as [string, string]] : []),
    ...(!away || row.visits ? [[t("facts.visits"), String(row.visits)] as [string, string]] : []),
    ...(row.workingMinutes > 0
      ? [
          [t("facts.booked"), t("facts.of", { booked: spell(row.bookedMinutes), all: spell(row.workingMinutes) })] as [string, string],
          [t("facts.free"), free > 0 ? spell(free) : t("facts.noFree")] as [string, string],
        ]
      : []),
  ];
  return (
    <dl className="desk-facts">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DoctorDetails({ row, date, books }: { row: RosterRow; date: string; books: boolean }) {
  const words = useWords(date);
  return (
    <>
      <section className="care-next desk-next now now-calm" aria-label={doctor(row)}>
        <p className="now-what">{words.status(row)}</p>
        <h2>{doctor(row)}</h2>
        <p>{[row.specialty, words.hours(row)].filter(Boolean).join(" \u00b7 ")}</p>
        <div className="now-acts">
          <DoctorActions row={row} date={date} books={books} />
        </div>
      </section>
      <DoctorFacts row={row} date={date} />
    </>
  );
}
