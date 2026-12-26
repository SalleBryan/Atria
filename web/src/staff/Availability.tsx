/**
 * A clinician's working week and time off (FR-DIR-03 to FR-DIR-05, FR-STF-10).
 *
 * What a role may do decides what is offered, from the same matrix the API
 * enforces:
 *
 *   a unit manager  the hours, blocks and leave of every clinician in the unit
 *   a clinician     reads theirs and who set them, and reports themselves away today
 *   the front desk  reads the unit's, and reports a clinician away today
 *
 * The manager decides because closing a day moves patients (ADR 0032). Today is
 * the exception: somebody who falls ill cannot wait for the manager.
 *
 * Each day is a card, drawn to the same hours as the others. Changes wait in a
 * bar until they are saved, and are kept while another clinician is looked at.
 * Blocking time a visit already holds is refused by the API, and the reason is
 * shown with the way to that day; leave and "unavailable" disrupt the visits
 * inside instead, and the page says how many patients were asked to choose a
 * new time. Visits the hours no longer cover stay booked and are listed until
 * somebody has dealt with each. The rules are in availabilityView.ts and tested.
 */

import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import { api, ApiError, type Me } from "../api/client";
import { useSession } from "../auth/session";
import { Checkbox, Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Alert, Calendar, Check, ChevronRight, Clock, Plus, Pulse, Stethoscope, User } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { DatePicker, SelectMenu } from "../components/Pickers";
import { daysOf, timeOptions, type Week, weekFrom } from "../components/WeekHours";
import { useTier } from "../layout/fit";
import { clock, initials } from "../patient/data";
import { dayShort } from "../patient/homeText";
import {
  type Availability as Found,
  changedDays,
  daysBetween,
  hoursInForce,
  inOrder,
  isNow,
  type Kind,
  KIND_TONE,
  MAX_LEAVE_DAYS,
  mayGive,
  type TimeOff,
  todayOf,
  totalOf,
  type VisitOutside,
  wrongWith,
} from "./availabilityView";
import { can, doctor, noonOf, roleOf, today, useStaffData } from "./data";
import { Ask, Broken, Go, reasonOf, Sheet, useTouched } from "./people";
import { placeOf } from "./rosterView";
import { Switch } from "./settingsParts";
import { Snackbar } from "./Snackbar";
import { useLive } from "./useLive";
import { toMinutes, weekdayOf } from "./weekRules";

/** What the days are drawn to when nobody works at all. */
const PLAIN_DAY = { from: 7 * 60, to: 17 * 60 };
/** The most the API keeps of a reason (core/booking.py::require_reason). */
const REASON_MAX = 500;

export function Availability() {
  const { state } = useSession();
  if (state.status !== "signed-in") return null;
  if (roleOf(state.me) === "TENANT_ADMIN") return <Navigate to="/console" replace />;
  return <UnitAvailability me={state.me} />;
}

/** The weekdays' names, Monday first, as the API counts them. */
function useWeekdays(): string[] {
  const { t, i18n } = useTranslation("settings");
  return t("weekdays", { returnObjects: true, lng: i18n.language }) as unknown as string[];
}

function useWords() {
  const { t, i18n } = useTranslation("availability");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const day = (date: string) => (date === today() ? t("off.today") : dayShort(noonOf(date), lng));
  return {
    spell: (minutes: number) =>
      minutes % 60
        ? t("time.both", { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, "0") })
        : t("time.hours", { h: minutes / 60 }),
    dates: (off: TimeOff) => (off.from === off.to ? day(off.from) : t("off.range", { from: day(off.from), to: day(off.to) })),
    times: (off: TimeOff) => (off.startTime ? t("off.part", { from: off.startTime, to: off.endTime }) : t("off.allDay")),
  };
}

function UnitAvailability({ me }: { me: Me }) {
  const { t } = useTranslation(["availability", "settings"]);
  const { state: directory } = useStaffData();
  const phone = useTier() === "mobile";
  const [params, setParams] = useSearchParams();
  const role = roleOf(me);
  const own = role === "CLINICIAN";
  const writes = can(role, "availability.write");
  const reports = can(role, "absence.report");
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

  const all = directory.status === "ready" ? directory.data.clinicians : [];
  const colleagues = all
    .filter((c) => (own ? c.clinicianProfileId === me.staffId : c.clinicId === me.clinicId))
    .sort((a, b) => doctor(a).localeCompare(doctor(b)));
  const clinician = colleagues.find((c) => c.clinicianProfileId === params.get("clinician")) ?? colleagues[0];
  const id = own ? (me.staffId ?? null) : (clinician?.clinicianProfileId ?? null);
  const { live, again } = useLive<Found>(id ? `/clinicians/${encodeURIComponent(id)}/availability` : null);
  const found = live.status === "ready" ? live.data : null;

  // A week being changed, by clinician: looking at a colleague does not lose it.
  const [drafts, setDrafts] = useState<Record<string, Week>>({});
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [taking, setTaking] = useState(false);
  const [giving, setGiving] = useState<TimeOff | null>(null);
  const [following, setFollowing] = useState(false);

  const saved = found ? weekFrom(hoursInForce(found)) : null;
  const draft = id ? drafts[id] : undefined;
  const week = draft ?? saved;
  const changed = saved && draft ? changedDays(saved, draft) : [];
  const wrong = draft ? wrongWith(draft) : null;
  const change = (next: Week | null) => {
    if (!id) return;
    setRefused(null);
    setDrafts(({ [id]: _was, ...rest }) => (next ? { ...rest, [id]: next } : rest));
  };

  const name = clinician ? doctor(clinician) : t("them");
  const names = useWeekdays();
  const wrongText = wrong && (wrong.kind === "none" ? t("wrong.none") : t("wrong.backwards", { day: names[Number(wrong.day)] }));

  async function put(days: Record<string, unknown>, done: string) {
    if (!id) return;
    setBusy(true);
    setRefused(null);
    try {
      await api(`/clinicians/${encodeURIComponent(id)}/hours`, { method: "PUT", json: { days } });
      change(null);
      setSaid(done);
      again();
      return true;
    } catch (caught) {
      // Saving the same week twice changes nothing more, so it can be sent again.
      setRefused(
        caught instanceof ApiError && caught.outcomeUnknown ? t("unsure.hours") : `${reasonOf(caught, t("failed"))} ${t("nothingChanged")}`,
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    if (wrongText) {
      navigator.vibrate?.([30, 40, 30]);
      return setRefused(wrongText);
    }
    void put(daysOf(draft), t("said.hours"));
  };

  const view = params.get("view") === "off" ? "off" : "week";
  const kinds: readonly Kind[] = writes ? ["BLOCK", "LEAVE", "UNAVAILABLE"] : reports ? ["UNAVAILABLE"] : [];
  const takeText = t(writes ? "take.open" : "take.absence");
  const picker = !own && colleagues.length > 1 && (
    <SelectMenu
      className="av-who"
      label={t("who")}
      value={id}
      width={300}
      searchable={colleagues.length > 8}
      onChange={(next) => {
        setRefused(null);
        go({ clinician: next });
      }}
      options={colleagues.map((c) => ({
        id: c.clinicianProfileId,
        label: doctor(c),
        hint: c.specialty ?? undefined,
        lead: (
          <span className="picker-avatar" aria-hidden="true">
            {initials(c.givenName, c.familyName)}
          </span>
        ),
      }))}
    />
  );

  const timeOff = found ? inOrder(found.timeOff) : [];
  const unset = saved && !totalOf(saved).days && !draft;
  const list = found && saved && week && (
    <section className="desk-list" aria-label={t("week.title")}>
      {found.visitsOutside.length > 0 && <Outside visits={found.visitsOutside} name={id ?? ""} />}
      {!writes && <SetBy found={found} own={own} />}
      {(!phone || found.visitsOutside.length > 0) && <h2 className="av-title">{t("week.title")}</h2>}
      {unset ? (
        <EmptyState icon={Clock} title={t("noHours.title")} body={t(writes ? "noHours.body" : "noHours.reader")}>
          {writes && (
            <button type="button" className="account-change" onClick={() => change(plainWeek())}>
              {t("noHours.do")}
            </button>
          )}
        </EmptyState>
      ) : (
        <WeekCards week={week} changed={changed} writes={writes && !busy} phone={phone} names={names} onChange={change} />
      )}
      {writes && !found.usesUnitHours && !draft && Object.keys(found.unitHours).length > 0 && (
        <RippleButton className="people-pill av-follow" onClick={() => setFollowing(true)}>
          {t("follow.open")}
        </RippleButton>
      )}
    </section>
  );
  const offs = found && <TimeOffList items={timeOff} may={{ writes, reports }} own={own} name={name} onGive={setGiving} />;

  return (
    <div className={`desk av${changed.length ? " av-waiting" : ""}`}>
      {phone ? (
        <>
          <header className="care-bar">
            <span className="care-logo" aria-hidden="true">
              <Pulse size={20} />
            </span>
            <span className="care-wordmark">ATRIA</span>
          </header>
          <div className="desk-head">
            <h1>{t("title")}</h1>
          </div>
          {picker}
        </>
      ) : (
        <header className="desk-bar">
          <h1>{t("title")}</h1>
          {picker}
        </header>
      )}

      {directory.status === "loading" && !own ? (
        <LoadingPane label={t("loading")} />
      ) : directory.status === "failed" && !own ? (
        <Broken icon={Clock} title={t("broken")} again={() => window.location.reload()} />
      ) : !id ? (
        <EmptyState icon={Stethoscope} title={t(own ? "nobody.own" : "nobody.title")} body={t(own ? "nobody.ownBody" : "nobody.body")} />
      ) : live.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : !found || !saved ? (
        <Broken icon={Clock} title={t("broken")} again={again} />
      ) : (
        <div className="desk-cols">
          <aside className="desk-open">
            <Now
              found={found}
              week={saved}
              name={own ? null : name}
              specialty={clinician?.specialty ?? null}
              take={kinds.length > 0 ? takeText : null}
              onTake={() => setTaking(true)}
            />
            {phone && (
              <div className="desk-tabs" role="group" aria-label={t("views")}>
                {(["week", "off"] as const).map((v) => (
                  <RippleButton
                    key={v}
                    className={`desk-tab${view === v ? " desk-tab-on" : ""}`}
                    aria-pressed={view === v}
                    onClick={() => go({ view: v === "week" ? null : v })}
                  >
                    {t(`view.${v}`)}
                    {v === "off" && timeOff.length > 0 && <span className="desk-count">{timeOff.length}</span>}
                  </RippleButton>
                ))}
              </div>
            )}
            {(!phone || view === "off") && offs}
          </aside>
          {(!phone || view === "week") && list}
        </div>
      )}

      {draft && saved && changed.length > 0 && (
        <form className="set-save" onSubmit={save} aria-label={t("unsaved", { count: changed.length })}>
          {(refused ?? wrongText) && <Notice tone="error">{refused ?? wrongText}</Notice>}
          <span>{t("unsaved", { count: changed.length })}</span>
          <button type="button" className="set-undo" disabled={busy} onClick={() => change(null)}>
            {t("undo")}
          </button>
          <button type="submit" className="set-keep" disabled={busy} aria-busy={busy || undefined}>
            {busy ? <LoadingIndicator size={20} label={t("saving")} /> : null}
            {busy ? t("saving") : t("save")}
          </button>
        </form>
      )}

      {taking && id && (
        <TakeSheet
          clinicianId={id}
          name={own ? null : name}
          kinds={kinds}
          todayOnly={!writes}
          title={takeText}
          onClose={() => setTaking(false)}
          onUnsure={again}
          onDone={(message) => {
            setTaking(false);
            setSaid(message);
            again();
          }}
        />
      )}
      {giving && id && (
        <GiveSheet
          clinicianId={id}
          off={giving}
          onClose={() => setGiving(null)}
          onDone={() => {
            setGiving(null);
            setSaid(t("said.given"));
            again();
          }}
        />
      )}
      {following && (
        <Sheet
          title={t("follow.title")}
          lede={t("follow.lede")}
          icon={Clock}
          held={busy}
          onClose={() => setFollowing(false)}
          foot={
            <>
              <RippleButton className="people-pill" disabled={busy} onClick={() => setFollowing(false)}>
                {t("cancel")}
              </RippleButton>
              <Go
                text={t("follow.go")}
                busyText={t("saving")}
                busy={busy}
                onClick={() => void put({}, t("said.follow")).then((ok) => ok && setFollowing(false))}
              />
            </>
          }
        >
          {refused && <Notice tone="error">{refused}</Notice>}
        </Sheet>
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}

/** Monday to Friday, to start from when nothing is set. */
function plainWeek(): Week {
  const week = weekFrom(null);
  return Object.fromEntries(Object.entries(week).map(([day, row]) => [day, { ...row, on: Number(day) < 5 }]));
}

/** Whose week it is, how much of it is worked, and what today looks like. */
function Now({
  found,
  week,
  name,
  specialty,
  take,
  onTake,
}: {
  found: Found;
  week: Week;
  name: string | null;
  specialty: string | null;
  take: string | null;
  onTake: () => void;
}) {
  const { t } = useTranslation("availability");
  const { spell } = useWords();
  const { days, minutes } = totalOf(week);
  const date = today();
  const now = todayOf(hoursInForce(found), found.timeOff, { date, time: clock.time(new Date()), weekday: weekdayOf(date) });
  const total = days ? t("now.total", { count: days, hours: spell(minutes) }) : t("now.none");
  const todays =
    now.kind === "works"
      ? t("now.works", { from: now.start, to: now.end })
      : now.kind === "off"
        ? t("now.off")
        : now.off.startTime
          ? t("now.awayUntil", { to: now.off.endTime })
          : t("now.away");
  return (
    <section className="care-next desk-next" aria-label={t("now.label")}>
      <p className="care-eyebrow">{t(!days ? "now.label" : found.usesUnitHours ? "now.unit" : "now.own").toUpperCase()}</p>
      <h2>{name ?? total}</h2>
      {name && <p className="care-who">{total}</p>}
      <p className={name ? "care-where" : "care-who"}>{[name && specialty, todays].filter(Boolean).join(" · ")}</p>
      {take && (
        <div className="care-actions">
          <RippleButton className="care-action care-action-main" onClick={onTake}>
            <Plus size={18} />
            <b>{take}</b>
          </RippleButton>
        </div>
      )}
    </section>
  );
}

/** Who to ask for a change. A unit with no manager says so: until it has one, nobody can make it. */
function SetBy({ found, own }: { found: Found; own: boolean }) {
  const { t, i18n } = useTranslation("availability");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { managers, hoursChangedAt } = found;
  const names = new Intl.ListFormat(lng === "pcm" ? "en" : lng, { type: "disjunction" }).format(managers);
  return (
    <p className={`av-setby${managers.length ? "" : " av-setby-none"}`}>
      <span className="av-setby-icon" aria-hidden="true">
        {managers.length ? <User size={20} /> : <Alert size={20} />}
      </span>
      <span>
        <b>{managers.length ? t("setBy.title", { names }) : t("setBy.none")}</b>
        {managers.length ? t(own ? "setBy.own" : "setBy.body") : t("setBy.noneBody")}
        {hoursChangedAt && ` ${t("setBy.changed", { day: dayShort(hoursChangedAt, lng) })}`}
      </span>
    </p>
  );
}

/** Visits booked before the hours changed, which nobody is there for now (owner decision 20). */
function Outside({ visits, name }: { visits: readonly VisitOutside[]; name: string }) {
  const { t, i18n } = useTranslation("availability");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const pages = usePages(visits, PAGE_ROWS, name);
  return (
    <section className="av-outside" aria-label={t("outside.title", { count: visits.length })}>
      <h2 className="av-title">{t("outside.title", { count: visits.length })}</h2>
      <p className="av-say">{t("outside.body")}</p>
      <ul>
        {pages.shown.map((visit) => (
          <li key={visit.appointmentId}>
            <Link to={`/console/visits/${encodeURIComponent(visit.appointmentId)}`}>
              <span>
                <b>
                  {dayShort(visit.startAt, lng)}, {clock.time(visit.startAt)}
                </b>
                {visit.reference}
              </span>
              <ChevronRight size={18} />
            </Link>
          </li>
        ))}
      </ul>
      {pages.pages > 1 && <Pager {...pages} onPrevious={pages.previous} onNext={pages.next} />}
    </section>
  );
}

function WeekCards({
  week,
  changed,
  writes,
  phone,
  names,
  onChange,
}: {
  week: Week;
  changed: readonly string[];
  writes: boolean;
  phone: boolean;
  names: readonly string[];
  onChange: (week: Week) => void;
}) {
  const { t } = useTranslation(["availability", "settings"]);
  const [open, setOpen] = useState<string | null>(null);
  const on = Object.values(week).filter((day) => day.on && day.end > day.start);
  const span = on.length
    ? {
        from: Math.floor(Math.min(...on.map((day) => toMinutes(day.start))) / 60) * 60,
        to: Math.ceil(Math.max(...on.map((day) => toMinutes(day.end))) / 60) * 60,
      }
    : PLAIN_DAY;
  return (
    <>
      <ol className="av-days">
        {names.map((name, i) => {
          const day = String(i);
          const row = week[day] as Week[string];
          const set = (patch: Partial<typeof row>) => onChange({ ...week, [day]: { ...row, ...patch } });
          const place = row.on ? placeOf(span, toMinutes(row.start), toMinutes(row.end)) : null;
          const backwards = row.on && row.end <= row.start;
          const text = row.on ? t("week.hours", { from: row.start, to: row.end }) : t("week.off");
          return (
            <li
              key={day}
              className={`av-day${row.on ? "" : " av-day-off"}${changed.includes(day) ? " av-day-changed" : ""}${backwards ? " av-day-wrong" : ""}`}
            >
              {writes && <Switch label={t("week.works", { day: name })} checked={row.on} onChange={(next) => set({ on: next })} />}
              <b>{name}</b>
              {row.on && writes && !phone ? (
                <span className="av-times">
                  {(["start", "end"] as const).map((end) => (
                    <SelectMenu
                      key={end}
                      label={t(`week.${end}`, { day: name })}
                      value={row[end]}
                      options={timeOptions(row[end])}
                      width={140}
                      onChange={(time) => set({ [end]: time })}
                    />
                  ))}
                </span>
              ) : row.on && writes ? (
                <RippleButton className="av-edit" aria-label={t("week.change", { day: name, hours: text })} onClick={() => setOpen(day)}>
                  {text}
                  <ChevronRight size={17} />
                </RippleButton>
              ) : (
                <span className="av-text">{text}</span>
              )}
              <span className="rs-lane" aria-hidden="true">
                {place && <span className="rs-works" style={{ left: `${place.left}%`, width: `${place.width}%` }} />}
              </span>
            </li>
          );
        })}
      </ol>
      {open && (
        <DaySheet
          name={names[Number(open)] ?? ""}
          row={week[open] as Week[string]}
          onClose={() => setOpen(null)}
          onDone={(times, everywhere) => {
            const next = Object.entries(week).map(([day, row]) => [
              day,
              day === open || (everywhere && row.on) ? { ...row, ...times } : row,
            ]);
            onChange(Object.fromEntries(next) as Week);
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

/** A day's hours on a phone, where two time fields do not fit beside its name. */
function DaySheet({
  name,
  row,
  onClose,
  onDone,
}: {
  name: string;
  row: Week[string];
  onClose: () => void;
  onDone: (times: { start: string; end: string }, everywhere: boolean) => void;
}) {
  const { t } = useTranslation("availability");
  const [times, setTimes] = useState({ start: row.start, end: row.end });
  const [everywhere, setEverywhere] = useState(false);
  const backwards = times.end <= times.start;
  return (
    <Sheet
      title={name}
      lede={t("day.lede")}
      icon={Clock}
      onClose={onClose}
      foot={
        <>
          <RippleButton className="people-pill" onClick={onClose}>
            {t("cancel")}
          </RippleButton>
          <Go text={t("day.go")} disabled={backwards} onClick={() => onDone(times, everywhere)} />
        </>
      }
    >
      <div className="people-form">
        <TimePair
          words={{ start: t("day.from"), end: t("day.until") }}
          start={times.start}
          end={times.end}
          wrong={backwards ? t("take.backwards") : null}
          onChange={(patch) => setTimes((was) => ({ ...was, ...patch }))}
        />
        <Checkbox checked={everywhere} onChange={setEverywhere}>
          {t("day.everywhere")}
        </Checkbox>
      </div>
    </Sheet>
  );
}

function TimePair({
  words,
  start,
  end,
  wrong,
  onChange,
}: {
  words: { start: string; end: string };
  start: string;
  end: string;
  wrong: string | null;
  onChange: (patch: { start?: string; end?: string }) => void;
}) {
  const times = { start, end };
  return (
    <div className="people-pair av-pair">
      {(["start", "end"] as const).map((which) => (
        <div className="field" key={which}>
          <span className="field-label">{words[which]}</span>
          <SelectMenu
            className={`people-select${which === "end" && wrong ? " select-invalid" : ""}`}
            label={words[which]}
            value={times[which]}
            width={200}
            options={timeOptions(times[which])}
            onChange={(time) => onChange({ [which]: time })}
          />
          {which === "end" && wrong && (
            <span className="field-error" role="alert">
              {wrong}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function TimeOffList({
  items,
  may,
  own,
  name,
  onGive,
}: {
  items: readonly TimeOff[];
  may: { writes: boolean; reports: boolean };
  own: boolean;
  name: string;
  onGive: (off: TimeOff) => void;
}) {
  const { t } = useTranslation("availability");
  const { dates, times } = useWords();
  const pages = usePages(items, PAGE_ROWS, name);
  const [date, time] = [today(), clock.time(new Date())];
  return (
    <section className="av-offs" aria-label={t("off.title")}>
      <h2 className="av-title">{t("off.title")}</h2>
      {items.length ? (
        <>
          <ul className="av-off-list">
            {pages.shown.map((off) => (
              <li key={off.groupId} className="av-off">
                <b>{dates(off)}</b>
                <span className={`desk-standing desk-standing-${KIND_TONE[off.kind]}`}>{t(`kind.${off.kind}`)}</span>
                <span>
                  {times(off)}
                  {isNow(off, date, time) && ` · ${t("off.now")}`}
                </span>
                {off.reason && <span className="av-why">{off.reason}</span>}
                {mayGive(off, may, date) && (
                  <RippleButton className="people-pill" onClick={() => onGive(off)}>
                    {t("give.open")}
                  </RippleButton>
                )}
              </li>
            ))}
          </ul>
          {pages.pages > 1 && <Pager {...pages} onPrevious={pages.previous} onNext={pages.next} />}
        </>
      ) : (
        <EmptyState icon={Calendar} title={t("off.none")} body={t(own ? "off.noneOwn" : "off.noneBody", { name })} />
      )}
    </section>
  );
}

function TakeSheet({
  clinicianId,
  name,
  kinds,
  todayOnly,
  title,
  onClose,
  onUnsure,
  onDone,
}: {
  clinicianId: string;
  /** Nothing when it is the reader's own time. */
  name: string | null;
  kinds: readonly Kind[];
  /** An absence reported without the manager covers today and nothing else. */
  todayOnly: boolean;
  title: string;
  onClose: () => void;
  onUnsure: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation("availability");
  const id = useId();
  const day = today();
  const [kind, setKind] = useState<Kind>(kinds[0] ?? "UNAVAILABLE");
  const [from, setFrom] = useState(day);
  const [to, setTo] = useState(day);
  const [whole, setWhole] = useState(false);
  const [times, setTimes] = useState({ start: "08:00", end: "12:00" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string; look?: boolean } | null>(null);
  const fields = useTouched<"reason">();
  // On a phone the sheet is longer than the screen, so what went wrong is brought into view.
  const wentWrong = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (failure) wentWrong.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [failure]);
  const leave = kind === "LEAVE";
  const part = !leave && !whole;
  const backwards = part && times.end <= times.start;
  const tooLong = leave && daysBetween(from, to) > MAX_LEAVE_DAYS;
  const missing = reason.trim() ? null : t("take.reasonMissing");
  const said = fields.said("reason", missing);

  // How many visits that time holds, before it is taken (FR-STF-08): marking
  // the wrong doctor away sends its messages at once.
  const asked =
    backwards || tooLong
      ? null
      : new URLSearchParams({ from, to: leave ? to : from, ...(part ? { startTime: times.start, endTime: times.end } : {}) }).toString();
  const [inside, setInside] = useState<{ asked: string; count: number; here: number } | null>(null);
  useEffect(() => {
    if (!asked) return;
    let live = true;
    api<{ visitsInside?: number; patientsHere?: number }>(`/clinicians/${encodeURIComponent(clinicianId)}/availability?${asked}`)
      .then(
        (found) =>
          live && setInside(found.visitsInside === undefined ? null : { asked, count: found.visitsInside, here: found.patientsHere ?? 0 }),
      )
      // Unread, nothing is said about it: the time can still be taken.
      .catch(() => live && setInside(null));
    return () => {
      live = false;
    };
  }, [clinicianId, asked]);
  const count = inside && inside.asked === asked ? inside.count : null;
  const here = count === null ? 0 : (inside?.here ?? 0);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (missing || backwards || tooLong) return fields.refuse(["reason"]);
    setBusy(true);
    setFailure(null);
    try {
      const done = await api<{ disrupted: unknown[]; unchanged?: unknown[] }>(`/clinicians/${encodeURIComponent(clinicianId)}/time-off`, {
        method: "POST",
        json: {
          kind,
          reason: reason.trim(),
          ...(leave ? { from, to } : { date: from }),
          ...(part ? { startTime: times.start, endTime: times.end } : {}),
        },
      });
      const told = done.disrupted.length;
      const left = done.unchanged?.length ?? 0;
      onDone(
        [told ? t("said.disrupted", { count: told }) : left ? null : t("said.taken"), left ? t("said.unchanged", { count: left }) : null]
          .filter(Boolean)
          .join(" "),
      );
    } catch (caught) {
      if (caught instanceof ApiError && caught.outcomeUnknown) {
        // It may have been recorded, and sending it again would record it twice.
        onUnsure();
        setFailure({ text: t("unsure.off") });
      } else if (caught instanceof ApiError && (caught.detail as { rule?: string } | undefined)?.rule === "ALREADY_OFF") {
        setFailure({ text: t("take.already") });
      } else if (caught instanceof ApiError && caught.status === 409 && kind === "BLOCK") {
        setFailure({ text: t("take.holds"), look: true });
      } else setFailure({ text: `${reasonOf(caught, t("failed"))} ${t("nothingChanged")}` });
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={title}
      lede={name ?? t("take.lede")}
      icon={Clock}
      onClose={onClose}
      held={busy}
      foot={
        <>
          <RippleButton className="people-pill" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </RippleButton>
          <Go text={t(todayOnly ? "take.goToday" : "take.go")} busyText={t("saving")} busy={busy} form={`${id}-form`} />
        </>
      }
    >
      <form id={`${id}-form`} ref={fields.form} className="people-form" onSubmit={(event) => void submit(event)} noValidate>
        {kinds.length > 1 ? (
          <div className="av-kinds" role="radiogroup" aria-label={t("take.kind")}>
            {kinds.map((k) => (
              <RippleButton
                key={k}
                role="radio"
                aria-checked={kind === k}
                className={`people-choice${kind === k ? " people-choice-on" : ""}`}
                onClick={() => setKind(k)}
              >
                <b>{t(`choice.${k}`)}</b>
                <i aria-hidden="true">{kind === k && <Check size={14} />}</i>
                <span>{t(`hint.${k}`)}</span>
              </RippleButton>
            ))}
          </div>
        ) : (
          <p className="people-note">{t(todayOnly ? "hint.today" : `hint.${kind}`)}</p>
        )}
        {!todayOnly && (
          <div className={leave ? "people-pair av-pair" : "av-one"}>
            <div className="field qd-day">
              <span className="field-label">{t(leave ? "take.first" : "take.day")}</span>
              <DatePicker
                label={t(leave ? "take.first" : "take.day")}
                min={day}
                value={from}
                onChange={(date) => {
                  setFrom(date);
                  if (to < date) setTo(date);
                }}
              />
            </div>
            {leave && (
              <div className="field qd-day">
                <span className="field-label">{t("take.last")}</span>
                <DatePicker label={t("take.last")} min={from} value={to} onChange={setTo} />
                {tooLong && (
                  <span className="field-error" role="alert">
                    {t("take.tooLong", { count: MAX_LEAVE_DAYS })}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
        {!leave && (
          <Checkbox checked={whole} onChange={setWhole}>
            {t("take.whole")}
          </Checkbox>
        )}
        {part && (
          <TimePair
            words={{ start: t("take.from"), end: t("take.until") }}
            start={times.start}
            end={times.end}
            wrong={backwards ? t("take.backwards") : null}
            onChange={(patch) => setTimes((was) => ({ ...was, ...patch }))}
          />
        )}
        {count !== null && (
          <p className={`people-note${count || here ? " av-inside" : ""}`} role="status">
            {here > 0 && `${t("take.here", { count: here })} `}
            {count ? t(kind === "BLOCK" ? "take.insideBlock" : "take.inside", { count }) : here ? "" : t("take.insideNone")}{" "}
            {(count > 0 || here > 0) && (
              <Link to={`/console?date=${from}${name ? `&clinician=${encodeURIComponent(clinicianId)}` : ""}`}>{t("take.look")}</Link>
            )}
          </p>
        )}
        <div className="field" {...fields.leaving("reason")}>
          <label className="field-label" htmlFor={id}>
            {t("take.reason")}
          </label>
          <textarea
            id={id}
            className={`qd-reason${said ? " input-invalid" : ""}`}
            maxLength={REASON_MAX}
            rows={2}
            value={reason}
            aria-invalid={!!said || undefined}
            aria-describedby={`${id}-about`}
            onChange={(event) => setReason(event.target.value)}
          />
          <span id={`${id}-about`} className={said ? "field-error" : "field-hint"} role={said ? "alert" : undefined}>
            {said ?? t("take.reasonHint")}
          </span>
        </div>
        <div ref={wentWrong} className="av-wrong">
          {failure && (
            <Notice tone="error">
              {failure.text}
              {failure.look && (
                <>
                  {" "}
                  <Link to={`/console?date=${from}${name ? `&clinician=${encodeURIComponent(clinicianId)}` : ""}`}>{t("take.look")}</Link>
                </>
              )}
            </Notice>
          )}
        </div>
      </form>
    </Sheet>
  );
}

/** Asked first: the time opens for booking at once, and visits already disturbed are not put back. */
function GiveSheet({ clinicianId, off, onClose, onDone }: { clinicianId: string; off: TimeOff; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation("availability");
  const { dates, times } = useWords();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function give() {
    setBusy(true);
    setFailure(null);
    try {
      await api(`/clinicians/${encodeURIComponent(clinicianId)}/time-off/${encodeURIComponent(off.groupId)}`, { method: "DELETE" });
      onDone();
    } catch (caught) {
      setFailure(
        caught instanceof ApiError && caught.outcomeUnknown ? t("unsure.give") : `${reasonOf(caught, t("failed"))} ${t("nothingChanged")}`,
      );
      setBusy(false);
    }
  }
  return (
    <Ask
      title={t("give.title")}
      lede={`${t(`kind.${off.kind}`)} · ${dates(off)} · ${times(off)}`}
      icon={Calendar}
      busy={busy}
      failure={failure}
      keep={t("cancel")}
      go={t("give.go")}
      busyText={t("saving")}
      onGo={() => void give()}
      onClose={onClose}
    >
      <p className="av-say">{t(off.kind === "BLOCK" ? "give.block" : "give.leave")}</p>
    </Ask>
  );
}
