/**
 * A unit's day for its manager: what needs them, who is working and how full
 * their day is, and every visit (one clear order of importance, 2026-12-26).
 *
 * The day itself is one line under its name. What is in trouble (unitView.ts)
 * comes first, each a card that opens the matter. The doctors follow: on a
 * phone those at work now under it and all of them on a tab, on a wide screen
 * beside it. Choosing a doctor shows only their visits.
 */

import { type ComponentType, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import type { Me } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Alert, Calendar, Chart, Check, Clock, Close, Mail, Search, User, Wallet } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { rank } from "../components/SearchSuggest";
import { Tabs } from "../components/Tabs";
import { useTier } from "../layout/fit";
import { initials } from "../patient/data";
import { dayLong } from "../patient/homeText";
import { DayCounts, DayHead, OpenRow, useDay, useStanding, VisitRow } from "./dayParts";
import { doctor, joinDirectory, mondayOf, noonOf, today, useStaffData } from "./data";
import { countDay, groupOf, sortDay } from "./deskView";
import { usePaymentsWaiting } from "./paymentsView";
import { NEARLY_FULL, type Roster, type RosterRow, STATUS_TONE } from "./rosterView";
import { Snackbar } from "./Snackbar";
import { aheadOf, atWork, type Need, needsOf, openFirst, sumOf } from "./unitView";
import { type Live, useLive } from "./useLive";

type Show = "needs" | "doctors" | "visits" | "moves" | "check";
const SHOWS: readonly Show[] = ["needs", "doctors", "visits", "moves", "check"];
/** How many doctors at work stand under what needs the manager; the rest are on their own tab. */
const AT_WORK = 4;

export function UnitBoard({ me }: { me: Me }) {
  const { t, i18n } = useTranslation(["unit", "desk"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const navigate = useNavigate();
  const phone = useTier() === "mobile";
  const { state: directory } = useStaffData();
  const data = directory.status === "ready" ? directory.data : undefined;
  const { params, go, date, isToday, toDay, state, reload, visits, named, record, busy, failed, said, hush } = useDay("CLINIC_MANAGER", me);

  const unit = me.clinicId ? `/clinics/${encodeURIComponent(me.clinicId)}` : null;
  const roster = useLive<Roster>(unit && `${unit}/roster?date=${date}`);
  const messages = useLive<{ counts: Record<string, number> }>(unit && isToday ? `${unit}/messages?day=${date}` : null);
  const report = useLive<{ attended: number; noShow: number }>(unit && isToday ? `${unit}/report?week=${mondayOf(date)}` : null);

  const [query, setQuery] = useState("");
  const words = query.trim();
  const doctors = roster.live.status === "ready" ? roster.live.data.clinicians : [];
  const failedMessages = messages.live.status === "ready" ? (messages.live.data.counts.FAILED ?? 0) : 0;
  const payments = usePaymentsWaiting(isToday ? me : null);
  const needs = needsOf(visits, doctors, failedMessages, Date.now(), payments);
  const unread = roster.live.status === "failed" || (isToday && messages.live.status === "failed");

  const checking = roster.live.status === "loading" || (isToday && messages.live.status === "loading");

  const chosen = params.get("clinician");
  const chosenName = chosen ? doctor(data?.clinicians.find((c) => c.clinicianProfileId === chosen)) : null;
  const asked = params.get("show") as Show | null;
  const wanted: Show = words || chosen ? "visits" : asked && SHOWS.includes(asked) ? asked : "needs";
  const show: Show = !phone && wanted === "doctors" ? "needs" : wanted;
  const tab = show === "moves" || show === "check" ? "visits" : show;

  const day = sortDay(visits);
  const theirs = openFirst(visits).filter((v) => !chosen || v.clinicianProfileId === chosen);
  const listed = words
    ? theirs.filter((v) => {
        const { clinician, type } = joinDirectory(data, v);
        return rank([named(v), v.reference, doctor(clinician, ""), type?.name ?? ""].join(" "), words) > 0;
      })
    : show === "check"
      ? day.check
      : show === "moves"
        ? day.due.filter((v) => v.state === "DISRUPTED")
        : theirs;
  const pages = usePages(listed, PAGE_ROWS, `${date}|${show}|${chosen}|${words}`);

  const open = (next: Show, clinician: string | null = null) => {
    setQuery("");
    go({ show: next, clinician });
  };
  const narrowed = chosenName ?? (show === "check" ? t("check.short") : show === "moves" ? t("moves.short") : null);

  const standing = useStanding();
  const sum = sumOf(visits, isToday);
  const visitsSaid = t(`sum.${sum.kind}`, "count" in sum ? { count: sum.count } : {});
  const working = atWork(doctors, isToday);
  const line =
    state.status !== "ready"
      ? ""
      : // On a wide screen how many doctors work stands over the doctors themselves.
        !phone || roster.live.status !== "ready"
        ? visitsSaid
        : t("sum.both", {
            visits: visitsSaid,
            doctors: doctors.length ? t("sum.working", { count: doctors.length, working: working.length }) : t("sum.noDoctors"),
          });

  const doctorCards = (
    <Doctors
      roster={roster.live}
      again={roster.again}
      chosen={chosen}
      onPick={(id) => (id === chosen ? open("needs") : open("visits", id))}
    />
  );

  const week = report.live.status === "ready" && report.live.data.attended + report.live.data.noShow > 0 ? report.live.data : null;
  const weekRow = week && (
    <OpenRow
      mark={<Chart size={20} />}
      plain
      title={t("week.title")}
      body={t("week.came", { count: week.attended + week.noShow, attended: week.attended })}
      to="/console/reports"
    />
  );

  const needList = (
    <>
      {(unread || needs.length > 0) && (
        <ul className="open-rows" aria-label={t("tab.needs")}>
          {unread && (
            <OpenRow
              mark={<Alert size={20} />}
              title={t("unread.title")}
              body={t("unread.body")}
              end={t("desk:tryAgain")}
              run={() => {
                roster.again();
                messages.again();
              }}
            />
          )}
          {needs.map((need) => (
            <NeedRow
              key={need.id === "away" ? need.clinicianProfileId : need.id}
              need={need}
              name={need.id === "away" ? doctor(data?.clinicians.find((c) => c.clinicianProfileId === need.clinicianProfileId)) : ""}
              onOpen={() => (need.id === "away" ? open("visits", need.clinicianProfileId) : open(need.id as Show))}
            />
          ))}
        </ul>
      )}
      {!needs.length && !unread && checking && <LoadingPane label={t("checking")} />}
      {!needs.length && !unread && !checking && <EmptyState icon={Check} title={t("calm.title")} body={t("calm.body")} />}
      {phone && working.length > 0 && (
        <section className="unit-now">
          <div className="unit-now-head">
            <h2>{t(isToday ? "people.now" : "people.day")}</h2>
            {working.length > AT_WORK && (
              <RippleButton className="top-link" onClick={() => open("doctors")}>
                {t("people.all", { count: doctors.length })}
              </RippleButton>
            )}
          </div>
          <ul className="open-rows" aria-label={t(isToday ? "people.now" : "people.day")}>
            {working.slice(0, AT_WORK).map((row) => {
              const ahead = aheadOf(row, visits, isToday);
              const booked = row.visits ? t("doctors.visits", { count: row.visits }) : t("sum.none");
              return (
                <OpenRow
                  key={row.clinicianProfileId}
                  mark={initials(row.givenName, row.familyName)}
                  plain
                  title={doctor(row)}
                  body={ahead ? t("people.join", { visits: booked, more: t(`people.${ahead.kind}`, ahead) }) : booked}
                  run={() => open("visits", row.clinicianProfileId)}
                />
              );
            })}
          </ul>
        </section>
      )}
      {weekRow && <ul className="open-rows">{weekRow}</ul>}
    </>
  );

  const visitList = (
    <>
      {narrowed && !words && (
        <RippleButton className="desk-who" onClick={() => open("visits")} aria-label={t("showAll", { name: narrowed })}>
          {narrowed}
          <Close size={14} />
        </RippleButton>
      )}
      {listed.length > 0 ? (
        <>
          <ul className="desk-cards" aria-label={t("desk:list")}>
            {pages.shown.map((visit) => {
              const { clinician, type } = joinDirectory(data, visit);
              const group = groupOf(visit);
              const withWhom = visit.sessionId ? t("desk:place", { place: visit.position ?? "" }) : clinician && doctor(clinician);
              return (
                <VisitRow
                  key={visit.appointmentId}
                  visit={visit}
                  name={named(visit)}
                  // One doctor's visits name them once, over the list.
                  detail={chosen ? [type?.name] : [withWhom, type?.name]}
                  // Where both answers stand on the card, they ask the question.
                  standing={group === "check" ? null : standing(visit, isToday)}
                  busy={busy}
                  onOpen={() => navigate(`/console/visits/${visit.appointmentId}?date=${date}`)}
                  act={
                    // One without a time is opened to be given one, not marked as here.
                    isToday && group === "due" && visit.state !== "DISRUPTED"
                      ? {
                          text: t("desk:arrived"),
                          named: t("desk:arrivedNamed", { name: named(visit) }),
                          run: () => void record(visit, "arrive"),
                        }
                      : undefined
                  }
                  onAnswer={group === "check" ? (came) => void record(visit, came ? "arrive" : "no-show") : undefined}
                />
              );
            })}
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
        <EmptyState icon={Search} title={t("desk:noMatch.title", { words })} body={t("desk:noMatch.body")}>
          <Link className="account-change" to="/console/patients">
            {t("desk:noMatch.register")}
          </Link>
        </EmptyState>
      ) : show === "check" || show === "moves" ? (
        <EmptyState icon={Check} title={t(`${show}.none`)} body={t(`${show}.noneBody`)} />
      ) : chosenName ? (
        <EmptyState icon={User} title={t("desk:none.clinician", { name: chosenName })} body={t("empty.doctor")} />
      ) : (
        <EmptyState
          icon={Calendar}
          title={isToday ? t("desk:none.today") : t("desk:none.day", { day: dayLong(noonOf(date), lng) })}
          body={t("desk:none.body")}
        >
          <Link className="account-change" to="/console/book">
            {t("desk:book")}
          </Link>
        </EmptyState>
      )}
    </>
  );

  return (
    <div className="desk ub">
      <DayHead
        me={me}
        phone={phone}
        date={date}
        onPick={toDay}
        clinician={chosen}
        query={query}
        onQuery={setQuery}
        onClinician={(id) => open("visits", id)}
        line={line}
      />

      {failed && <Notice tone="error">{failed}</Notice>}

      {state.status === "loading" ? (
        <LoadingPane label={t("desk:loading")} />
      ) : state.status === "failed" ? (
        <EmptyState icon={Calendar} title={t("desk:broken.title")} body={t("desk:broken.body")}>
          <button type="button" className="account-change" onClick={() => reload()}>
            {t("desk:tryAgain")}
          </button>
        </EmptyState>
      ) : (
        <div className="desk-cols">
          <section className="desk-list" aria-label={t(`tab.${tab}`)}>
            {!words && (
              <div className="day-parts">
                <Tabs
                  label={t("desk:filters")}
                  options={(phone ? (["needs", "doctors", "visits"] as const) : (["needs", "visits"] as const)).map((id) => ({
                    id,
                    label: t(`tab.${id}`),
                    count: id === "needs" ? needs.length : id === "doctors" ? doctors.length : day.all.length,
                  }))}
                  value={tab}
                  onChange={(id) => open(id)}
                />
                {show === "visits" && !chosen && day.all.length > 0 && <DayCounts counts={countDay(visits)} ahead={date > today()} />}
              </div>
            )}
            {tab === "needs" ? <div className="ub-needs">{needList}</div> : tab === "doctors" ? doctorCards : visitList}
          </section>
          {!phone && (
            <aside className="ub-doctors" aria-label={t("tab.doctors")}>
              <div className="unit-now-head">
                <h2>{t("tab.doctors")}</h2>
                {doctors.length > 0 && (
                  <p className="top-line">{t("people.working", { count: doctors.length, working: working.length })}</p>
                )}
              </div>
              {doctorCards}
            </aside>
          )}
        </div>
      )}

      <Snackbar message={said} onDone={hush} />
    </div>
  );
}

/** The hospital's day in one sentence (HospitalDay.tsx): how many are still to be seen, and by how many doctors. */
export function UnitToday({
  label,
  line,
  here,
  coming,
  booked,
  ask,
  date,
  doctors,
}: {
  /** What the sentence is about, when it is not the reader's own unit. */
  label?: string;
  /** Said in place of the doctors, when more than one unit is shown. */
  line?: string;
  here: number;
  coming: number;
  booked: number;
  ask: number;
  date: string;
  doctors: RosterRow[] | null;
}) {
  const { t } = useTranslation(["unit", "desk"]);
  const isToday = date === today();
  const left = here + coming;
  const working = doctors?.filter((d) => (isToday ? d.status === "ON_SHIFT" : d.status === "SCHEDULED")).length ?? 0;
  const title = !booked
    ? t("now.none")
    : !isToday
      ? t("now.booked", { count: booked })
      : left
        ? t("now.left", { count: left })
        : ask
          ? t("now.over")
          : t("now.seen");
  return (
    <section className="care-next desk-next" aria-label={label ?? t("now.label")}>
      <p className="care-eyebrow">{(label ?? t("now.label")).toUpperCase()}</p>
      <h2>{title}</h2>
      {line && <p className="care-who">{line}</p>}
      {doctors && doctors.length > 0 && (
        <p className="care-who">{t(isToday ? "now.onShift" : "now.working", { count: doctors.length, working })}</p>
      )}
      {isToday && left > 0 && <p className="care-where">{t("now.split", { here, coming })}</p>}
    </section>
  );
}

const NEED_ICON: Record<Need["id"], ComponentType<{ size?: number }>> = {
  away: User,
  moves: Calendar,
  check: Clock,
  payments: Wallet,
  messages: Mail,
};

function NeedRow({ need, name, onOpen }: { need: Need; name: string; onOpen: () => void }) {
  const { t } = useTranslation("unit");
  const Mark = NEED_ICON[need.id];
  const part = need.id === "away" && !need.allDay;
  return (
    <OpenRow
      mark={<Mark size={20} />}
      title={part ? t("away.titlePart", { name }) : t(`${need.id}.title`, { count: need.count, name })}
      body={part ? t("away.bodyPart", { count: need.count }) : t(`${need.id}.body`, { count: need.count })}
      {...(need.id === "messages" || need.id === "payments" ? { to: `/console/${need.id}` } : { run: onOpen })}
    />
  );
}

/** The unit's doctors in the roster's order: working first, then later, then away. */
export function Doctors({
  roster,
  again,
  chosen,
  onPick,
}: {
  roster: Live<Roster>;
  again: () => void;
  chosen: string | null;
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation(["unit", "desk"]);
  if (roster.status === "loading") return <LoadingPane label={t("doctors.loading")} />;
  if (roster.status === "failed")
    return (
      <EmptyState icon={User} title={t("doctors.broken")} body={t("desk:broken.body")}>
        <button type="button" className="account-change" onClick={again}>
          {t("desk:tryAgain")}
        </button>
      </EmptyState>
    );
  if (!roster.data.clinicians.length) return <EmptyState icon={User} title={t("doctors.none")} body={t("doctors.noneBody")} />;
  return (
    <ul className="unit-doctors" aria-label={t("tab.doctors")}>
      {roster.data.clinicians.map((row) => {
        const load = row.load === null ? null : Math.min(1, row.load);
        const off = row.status === "OFF" || row.status === "LEAVE";
        return (
          <li key={row.clinicianProfileId}>
            <RippleButton
              className={`unit-doctor${row.clinicianProfileId === chosen ? " unit-doctor-on" : ""}${off ? " unit-doctor-off" : ""}`}
              aria-pressed={row.clinicianProfileId === chosen}
              onClick={() => onPick(row.clinicianProfileId)}
            >
              <span className="unit-face" aria-hidden="true">
                {initials(row.givenName, row.familyName)}
              </span>
              <span className="unit-doctor-name">
                <b>{doctor(row)}</b>
                <span>{row.specialty}</span>
              </span>
              <span className={`desk-standing desk-standing-${STATUS_TONE[row.status]}`}>{t(`status.${row.status}`)}</span>
              <span className="unit-doctor-day">
                <span>{!off && row.startsAt ? t("doctors.hours", { from: row.startsAt, to: row.endsAt }) : t("doctors.notWorking")}</span>
                <b>{t("doctors.visits", { count: row.visits })}</b>
              </span>
              {load !== null && (
                <span
                  className="unit-load"
                  role="meter"
                  aria-label={t("doctors.load", { name: doctor(row) })}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(load * 100)}
                >
                  <span className={load >= NEARLY_FULL ? "unit-load-full" : undefined} style={{ width: `${Math.round(load * 100)}%` }} />
                </span>
              )}
            </RippleButton>
          </li>
        );
      })}
    </ul>
  );
}
