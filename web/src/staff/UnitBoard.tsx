/**
 * A unit's day for its manager: what needs them, who is working and how full
 * their day is, and every visit.
 *
 * The desk works visit by visit; a manager looks after the unit, so the page
 * opens on what is in trouble (unitView.ts) and on the doctors. Choosing a
 * doctor shows only their visits. On a phone these are three tabs, one at a
 * time; on a wide screen the doctors stay open and the other two share the
 * column beside them.
 */

import { type ComponentType, type ReactNode, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import { api, type Me } from "../api/client";
import { startPolling } from "../api/network";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Alert, Calendar, Chart, Check, ChevronRight, Clock, Close, ListOrdered, Mail, Search, User } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { rank } from "../components/SearchSuggest";
import { useTier } from "../layout/fit";
import { initials } from "../patient/data";
import { dayLong } from "../patient/homeText";
import { DayHead, DeskCard, useDay } from "./dayParts";
import { doctor, joinDirectory, mondayOf, noonOf, today, useStaffData } from "./data";
import { groupOf, sortDay } from "./deskView";
import { runsQueue } from "./Queue";
import { type Roster, type RosterRow, ROSTER_STATUS } from "./Roster";
import { Snackbar } from "./Snackbar";
import { type Need, needsOf, openFirst } from "./unitView";

type Show = "needs" | "doctors" | "visits" | "moves" | "check";
const SHOWS: readonly Show[] = ["needs", "doctors", "visits", "moves", "check"];
const REFRESH_MS = 60_000;
/** The day is nearly full from here: the bar changes colour, as on the roster. */
const NEARLY_FULL = 0.85;

type Live<T> = { status: "loading" } | { status: "failed" } | { status: "ready"; data: T };

/** A reading kept fresh while it is on screen. One that worked stays when a later one fails. */
function useLive<T>(path: string | null): { live: Live<T>; again: () => void } {
  const [held, setHeld] = useState<{ path: string | null; live: Live<T> }>({ path, live: { status: "loading" } });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!path) return;
    let on = true;
    const read = () =>
      api<T>(path).then(
        (data) => {
          if (on) setHeld({ path, live: { status: "ready", data } });
        },
        (caught: unknown) => {
          if (on) setHeld((was) => (was.path === path && was.live.status === "ready" ? was : { path, live: { status: "failed" } }));
          throw caught;
        },
      );
    const stop = startPolling(read, REFRESH_MS, { immediate: true });
    return () => {
      on = false;
      stop();
    };
  }, [path, turn]);
  const again = useCallback(() => {
    setHeld({ path, live: { status: "loading" } });
    setTurn((n) => n + 1);
  }, [path]);
  return { live: held.path === path ? held.live : { status: "loading" }, again };
}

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
  const needs = needsOf(visits, doctors, failedMessages);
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
  const queue = runsQueue(data?.types ?? [], me.clinicId);
  const narrowed = chosenName ?? (show === "check" ? t("desk:show.check") : show === "moves" ? t("moves.short") : null);

  const tabs = (
    <div className="desk-tabs" role="group" aria-label={t("desk:filters")}>
      {(phone ? (["needs", "doctors", "visits"] as const) : (["needs", "visits"] as const)).map((id) => (
        <RippleButton key={id} className={`desk-tab${tab === id ? " desk-tab-on" : ""}`} aria-pressed={tab === id} onClick={() => open(id)}>
          {t(`tab.${id}`)}{" "}
          <span className="desk-count">{id === "needs" ? needs.length : id === "doctors" ? doctors.length : day.all.length}</span>
        </RippleButton>
      ))}
    </div>
  );

  const doctorCards = (
    <Doctors
      roster={roster.live}
      again={roster.again}
      chosen={chosen}
      onPick={(id) => (id === chosen ? open("needs") : open("visits", id))}
    />
  );

  const needList = (
    <>
      {unread && (
        <NeedCard icon={Alert} title={t("unread.title")} body={t("unread.body")}>
          <RippleButton
            className="unit-need-do"
            onClick={() => {
              roster.again();
              messages.again();
            }}
          >
            {t("desk:tryAgain")}
          </RippleButton>
        </NeedCard>
      )}
      {needs.map((need) => (
        <NeedRow
          key={need.id === "away" ? need.clinicianProfileId : need.id}
          need={need}
          name={need.id === "away" ? doctor(data?.clinicians.find((c) => c.clinicianProfileId === need.clinicianProfileId)) : ""}
          onOpen={() => (need.id === "away" ? open("visits", need.clinicianProfileId) : open(need.id as Show))}
        />
      ))}
      {!needs.length && !unread && checking && <LoadingPane label={t("checking")} />}
      {!needs.length && !unread && !checking && <EmptyState icon={Check} title={t("calm.title")} body={t("calm.body")} />}
      {report.live.status === "ready" && report.live.data.attended + report.live.data.noShow > 0 && (
        <Link className="unit-week" to="/console/reports">
          <Chart size={20} />
          <span>
            <b>{t("week.title")}</b>
            {t("week.came", {
              count: report.live.data.attended + report.live.data.noShow,
              attended: report.live.data.attended,
            })}
          </span>
          <ChevronRight size={18} />
        </Link>
      )}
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
            {pages.shown.map((visit) => (
              <DeskCard
                key={visit.appointmentId}
                visit={visit}
                name={named(visit)}
                on={false}
                next={false}
                today={isToday}
                busy={busy}
                onOpen={() => navigate(`/console/visits/${visit.appointmentId}?date=${date}`)}
                onArrive={() => void record(visit, "arrive")}
                onAnswer={(came) => void record(visit, came ? "arrive" : "no-show")}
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
    <div className="desk unit">
      <DayHead
        me={me}
        phone={phone}
        date={date}
        onPick={toDay}
        clinician={chosen}
        query={query}
        onQuery={setQuery}
        onClinician={(id) => open("visits", id)}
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
          <div className="unit-main">
            {!words && (
              <UnitToday
                here={day.here.length}
                coming={day.due.filter((v) => v.state !== "DISRUPTED").length}
                booked={day.all.filter((v) => groupOf(v) !== "done" || !v.state.endsWith("CANCELLED")).length}
                ask={day.check.length}
                date={date}
                doctors={roster.live.status === "ready" ? doctors : null}
                queue={queue && isToday}
              />
            )}
            {!phone && doctorCards}
          </div>
          <section className="desk-list" aria-label={t(`tab.${tab}`)}>
            {!words && tabs}
            {tab === "needs" ? <div className="unit-needs">{needList}</div> : tab === "doctors" ? doctorCards : visitList}
          </section>
        </div>
      )}

      <Snackbar message={said} onDone={hush} />
    </div>
  );
}

/** The unit in one sentence: how many are still to be seen, and by how many doctors. */
function UnitToday({
  here,
  coming,
  booked,
  ask,
  date,
  doctors,
  queue,
}: {
  here: number;
  coming: number;
  booked: number;
  ask: number;
  date: string;
  doctors: RosterRow[] | null;
  queue: boolean;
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
    <section className="care-next desk-next" aria-label={t("now.label")}>
      <p className="care-eyebrow">{t("now.label").toUpperCase()}</p>
      <h2>{title}</h2>
      {doctors && doctors.length > 0 && (
        <p className="care-who">{t(isToday ? "now.onShift" : "now.working", { count: doctors.length, working })}</p>
      )}
      {isToday && left > 0 && <p className="care-where">{t("now.split", { here, coming })}</p>}
      {queue && (
        <div className="care-actions">
          <Link className="care-action care-action-main" to="/console/queue">
            <ListOrdered size={19} />
            <b>{t("desk:queue")}</b>
          </Link>
        </div>
      )}
    </section>
  );
}

const NEED_ICON: Record<Need["id"], ComponentType<{ size?: number }>> = { away: User, moves: Calendar, check: Clock, messages: Mail };

function NeedRow({ need, name, onOpen }: { need: Need; name: string; onOpen: () => void }) {
  const { t } = useTranslation("unit");
  return (
    <NeedCard
      icon={NEED_ICON[need.id]}
      title={need.id === "away" && !need.allDay ? t("away.titlePart", { name }) : t(`${need.id}.title`, { count: need.count, name })}
      body={need.id === "away" && !need.allDay ? t("away.bodyPart", { count: need.count }) : t(`${need.id}.body`, { count: need.count })}
    >
      {need.id === "messages" ? (
        <Link className="unit-need-do" to="/console/messages">
          {t("messages.do")}
        </Link>
      ) : (
        <RippleButton className="unit-need-do" onClick={onOpen}>
          {t(`${need.id}.do`)}
        </RippleButton>
      )}
    </NeedCard>
  );
}

function NeedCard({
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

/** The unit's doctors in the roster's order: working first, then later, then away. */
function Doctors({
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
              <span className={`desk-standing desk-standing-${ROSTER_STATUS[row.status].tone}`}>{t(`status.${row.status}`)}</span>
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
