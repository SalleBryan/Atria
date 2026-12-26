/**
 * The audit log (FR-ADM-04, FR-ADM-05): every time staff signed in or failed to
 * (ADR 0037), opened or changed a patient's record, and every other privileged change. A tenant administrator
 * reads every unit's; a unit manager their own. The API decides that too
 * (audit.read).
 *
 * Two views. The log is every action, newest first, under the day it happened,
 * each on its own card: when, who, and what they did. The week's
 * changes are the visits staff moved or cancelled, by person (FR-STF-13); a
 * unit manager opens on those.
 *
 * A card says how many patients an action touched, never who they were: the
 * console shows aggregates by default (FR-ADM-05). The export names each
 * patient record, and exporting is itself recorded.
 */

import { type ReactNode, useEffect, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";

import { apiFile } from "../api/client";
import { useSession } from "../auth/session";
import { RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Calendar, ChevronRight, Download, Eye, Lock, Pencil, Search, Shield, User } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { PageTop } from "../components/PageTop";
import { Tabs } from "../components/Tabs";
import { useTier } from "../layout/fit";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { actionKey, type AuditEntry, byDay, type Change, fieldWords, plain, subjectName } from "./auditView";
import { mondayOf, noonOf, isDate, roleOf, shiftDate, today, useStaffData } from "./data";
import { sentence } from "./labels";
import { Bars, Broken, Pick, PickDay, Shown, Steps, useAddress } from "./logParts";
import { Snackbar } from "./Snackbar";
import { useLive } from "./useLive";

export type { AuditEntry } from "./auditView";

interface Page {
  count: number;
  nextCursor: string | null;
  entries: AuditEntry[];
  actors: { personId: string; name: string; role: string | null }[];
  actions: string[];
}

/** Each recorded action in English, for the overview when its own words lack one. */
export const ACTION_LABEL: Record<string, string> = {
  "appointment.read": "Opened a visit",
  "appointment.create": "Booked a visit",
  "appointment.cancel": "Cancelled a visit",
  "appointment.reschedule": "Moved a visit",
  "appointment.confirm": "Confirmed a visit",
  "appointment.arrive": "Recorded an arrival",
  "appointment.start": "Started a consultation",
  "appointment.complete": "Completed a visit",
  "appointment.no_show": "Marked a no-show",
  "appointment.undo": "Took back an arrival or a no-show",
  "appointment.left": "Recorded a patient who left unseen",
  "schedule.day": "Viewed a unit's day",
  "schedule.calendar": "Viewed a calendar",
  "availability.hours": "Changed working hours",
  "availability.time_off": "Took time off",
  "availability.give_back": "Gave back time off",
  "staff.create": "Created a staff account",
  "staff.update_roles": "Changed a role",
  "staff.suspend": "Suspended an account",
  "staff.reinstate": "Reinstated an account",
  "staff.delete": "Deleted a staff account",
  "staff.restore": "Restored a staff account",
  "staff.reset_authenticator": "Reset an authenticator",
  "patient.delete": "Deleted a patient account",
  "patient.restore": "Restored a patient account",
  "message.log": "Read the message log",
  "payment.read": "Checked a payment",
  "payment.start": "Asked for a payment",
  "payment.cash": "Took a fee in cash",
  "payment.cash_undo": "Took back a cash payment recorded by mistake",
  "payment.taken": "Read the payments taken",
  "payment.list": "Read the unresolved payments",
  "payment.check": "Checked an unresolved payment",
  "payment.close": "Closed an unresolved payment",
  "session.doctors": "Changed a session's doctors",
  "appointment.place": "Set a procedure's time",
  "appointment.decline": "Declined a procedure request",
  "care_context.read": "Read intake answers",
  "care_context.write": "Wrote intake answers",
  "patient.create": "Registered a patient",
  "patient.read": "Opened a patient's record",
  "patient.search": "Searched for a patient",
  "queue.read": "Viewed the queue",
  "queue.ticket": "Gave a queue place",
  "queue.call_next": "Called the next patient",
  "request.inbox": "Viewed procedure requests",
  "session.publish": "Published a session",
  "session.close": "Closed a session",
  "settings.tenant": "Changed hospital settings",
  "settings.unit": "Changed a unit",
  "settings.unit_create": "Added a unit",
  "settings.unit_delete": "Removed a unit",
  "settings.type_create": "Added a visit type",
  "settings.type_change": "Changed a visit type",
  "settings.form_create": "Added an intake form",
  "settings.form_change": "Changed an intake form",
  "settings.fee_band": "Changed a fee",
  "staff.priority_allowance": "Changed a priority allowance",
  "staff.reset_password": "Issued a temporary password",
  "staff.update_profile": "Corrected clinician details",
  "staff.read_profile": "Opened clinician details",
  "staff.own_mobile": "Changed their own mobile",
  "audit.export": "Exported the audit log",
  "sign_in.ok": "Signed in",
  "sign_in.wrong_password": "Typed a wrong password",
  "sign_in.wrong_code": "Typed a wrong authenticator code",
  "sign_in.locked": "Was stopped after too many wrong tries",
  "sign_in.expired": "Used a temporary password that had expired",
  "sign_in.suspended": "Tried to sign in to a suspended account",
  "sign_in.unknown": "Tried to sign in without a staff account",
  "sign_in.refused": "Could not sign in",
};

const VIEWS = ["log", "changes"] as const;
type View = (typeof VIEWS)[number];
/** The periods offered, in days; the service reads 31 at most (data/audit.MAX_DAYS). */
const PERIODS = ["1", "7", "31"];
const PERIOD = "7";
const KINDS = ["all", "READ", "WRITE", "SIGN_IN"] as const;
const ANY = "all";
const SLOW = { every: 5 * 60_000 };

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Where it was done from. Through the website, the address is the web host's word for it. */
function fromWhere(t: TFunction<"audit">, { source }: AuditEntry) {
  if (source.reportedIp) return t("fromSite", { ip: source.reportedIp });
  return source.ip ? t("from", { ip: source.ip }) : t("fromUnknown");
}

export function AuditLog() {
  const { t } = useTranslation("audit");
  const { state } = useSession();
  const { params, go } = useAddress();
  if (state.status !== "signed-in") return null;
  const role = roleOf(state.me);
  if (role !== "TENANT_ADMIN" && role !== "CLINIC_MANAGER") return <Navigate to="/console" replace />;
  const admin = role === "TENANT_ADMIN";
  const first: View = admin ? "log" : "changes";
  const view = VIEWS.find((id) => id === params.get("view")) ?? first;
  const views = (
    <Tabs
      label={t("views")}
      options={VIEWS.map((id) => ({ id, label: t(`view.${id}`) }))}
      value={view}
      onChange={(id) => go({ view: id === first ? null : id })}
    />
  );
  return (
    <div className={`desk unit log${admin ? " hospital" : ""}`}>
      {view === "changes" ? <WeekChanges views={views} /> : <FullLog admin={admin} views={views} />}
    </div>
  );
}

/** An action in words, with the unit, clinician or visit type it touched where that is known. */
function useDid() {
  const { t } = useTranslation("audit");
  const { state } = useStaffData();
  const places = state.status === "ready" ? state.data : undefined;
  const did = (action: string, subject?: Pick<AuditEntry, "subjectType" | "subjectId" | "subjectName">) => {
    const name = subject && subjectName(subject, places);
    return t(`did.${actionKey(action)}`, { name, context: name ? "named" : undefined, defaultValue: action });
  };
  return { t, places, did };
}

function FullLog({ admin, views }: { admin: boolean; views: ReactNode }) {
  const { t, places, did } = useDid();
  const { i18n } = useTranslation();
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const tier = useTier();
  const phone = tier === "mobile";
  const wide = tier === "desktop";
  const { params, go } = useAddress();

  const period = PERIODS.find((id) => id === params.get("days")) ?? PERIOD;
  const kind = KINDS.find((id) => id === params.get("kind")) ?? ANY;
  const actor = params.get("who");
  const action = params.get("did");
  // The last day read. The log is kept for good, so it opens on any day, a period at a time.
  const asked = params.get("to");
  const until = asked && isDate(asked) && asked < today() ? asked : today();
  const ask = new URLSearchParams({ from: shiftDate(until, 1 - Number(period)), to: until });
  if (actor) ask.set("actor", actor);
  if (action) ask.set("action", action);
  if (kind !== ANY) ask.set("kind", kind);
  const filters = ask.toString();

  // Each page's cursor, so a page can be gone back to. Another filter starts again.
  const [walk, setWalk] = useState<{ filters: string; cursors: string[] }>({ filters, cursors: [] });
  const cursors = walk.filters === filters ? walk.cursors : [];
  const cursor = cursors.at(-1);
  const { live, again } = useLive<Page>(
    `/audit?${filters}&limit=${PAGE_ROWS}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    SLOW,
  );
  const page = live.status === "ready" ? live.data : null;
  // The names and actions to choose from stay while the next page is read.
  const [known, setKnown] = useState<Pick<Page, "actors" | "actions">>({ actors: [], actions: [] });
  useEffect(() => {
    if (page) setKnown({ actors: page.actors, actions: page.actions });
  }, [page]);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (cursors.length) top.current?.scrollIntoView?.({ block: "start" });
  }, [cursors.length]);

  const [exporting, setExporting] = useState(false);
  const [told, setTold] = useState<string | null>(null);
  const save = async () => {
    setExporting(true);
    try {
      const file = await apiFile(`/audit/export?${filters}`);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file.blob);
      link.download = file.name ?? "Atria Audit log.csv";
      link.click();
      URL.revokeObjectURL(link.href);
      setTold(t("export.done"));
    } catch (error) {
      setTold(error instanceof Error ? sentence(error.message) : t("export.failed"));
    } finally {
      setExporting(false);
    }
  };

  const narrowed = Boolean(actor || action || kind !== ANY);
  const at = cursors.length;
  const unitName = (id: string | null) => places?.clinics.find((c) => c.clinicId === id)?.name;
  // A unit manager reads one unit's log; for an administrator the unit is said once.
  const inSentence = (e: AuditEntry) => !admin || (e.subjectType === "CLINIC" && e.subjectId === e.clinicId);
  const flagged = (page?.entries ?? []).filter((e) => e.flags.length).length;
  const dayName = (day: string) =>
    day === today()
      ? t("today")
      : day === shiftDate(today(), -1)
        ? t("yesterday", { day: dayShort(noonOf(day), lng) })
        : dayShort(noonOf(day), lng);
  const then = until === today() ? null : dayShort(noonOf(until), lng);
  const span = then ? t("period.until", { count: Number(period), day: then }) : t("period.days", { count: Number(period) });
  const kindName = (id: string) => t(id === ANY ? "kinds.any" : `kinds.${id}`);
  const chosenNow = [
    span,
    actor && known.actors.find((a) => a.personId === actor)?.name,
    action && capital(did(action)),
    kind !== ANY && kindName(kind),
  ]
    .filter(Boolean)
    .join(", ");
  const line = page && page.count > 0 && (
    <>
      <strong>{t("count", { count: page.count })}</strong>,{" "}
      {flagged ? <strong className="said-wait">{t("flaggedHere", { count: flagged })}</strong> : t("noneFlagged")}
    </>
  );
  const filtersOf = (
    <>
      <Pick
        label={t("who.label")}
        value={actor ?? ANY}
        width={260}
        options={[{ id: ANY, label: t("who.any") }, ...known.actors.map((a) => ({ id: a.personId, label: a.name }))]}
        onChange={(id) => go({ who: id === ANY ? null : id })}
      />
      <Pick
        label={t("what.label")}
        value={action ?? ANY}
        width={300}
        options={[{ id: ANY, label: t("what.any") }, ...known.actions.map((id) => ({ id, label: capital(did(id)) }))]}
        onChange={(id) => go({ did: id === ANY ? null : id })}
      />
      <Pick
        label={t("filters")}
        value={kind}
        width={260}
        options={KINDS.map((id) => ({ id, label: kindName(id) }))}
        onChange={(id) => go({ kind: id === ANY ? null : id })}
      />
    </>
  );
  const rules = (
    <section className="pay-ways log-rules" aria-label={t("rules.title")}>
      <h2>{t("rules.title")}</h2>
      <ul>
        {(
          [
            ["said", Eye],
            ["signIn", Lock],
            ["kept", Shield],
            ["counted", User],
            ["exported", Download],
          ] as const
        ).map(([id, RuleIcon]) => (
          <li key={id}>
            <RuleIcon size={19} />
            {t(id === "said" ? "said" : `rules.${id}`)}
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <>
      <PageTop
        title={t("title")}
        wide
        under={
          <Shown icon={Shield} words={chosenNow}>
            <Pick
              label={t("period.label")}
              value={period}
              width={220}
              options={PERIODS.map((id) => ({ id, label: t(then ? "period.length" : "period.days", { count: Number(id) }) }))}
              onChange={(id) => go({ days: id === PERIOD ? null : id })}
            />
            <PickDay
              value={until}
              last={today()}
              label={t("period.pick", { day: then ?? t("today") })}
              text={then ? t("period.upTo", { day: then }) : t("period.upToToday")}
              onPick={(day) => go({ to: day >= today() ? null : day })}
            />
            {!wide && filtersOf}
          </Shown>
        }
        tools={
          Boolean(page?.count) && (
            <RippleButton
              className={phone ? "top-button" : "top-do"}
              aria-label={t("export.do")}
              aria-busy={exporting || undefined}
              disabled={exporting}
              onClick={() => void save()}
            >
              {exporting ? <LoadingIndicator size={20} label={t("export.busy")} /> : <Download size={phone ? 22 : 18} />}
              {!phone && t("export.do")}
            </RippleButton>
          )
        }
      />
      <div className="log-cols">
        {wide && (
          <aside className="log-aside" aria-label={t("summary")}>
            {rules}
          </aside>
        )}
        <section className="log-main" aria-label={t("list")}>
          <div className="log-parts log-parts-kept" ref={top}>
            {views}
            {wide && <div className="log-ways">{filtersOf}</div>}
            {line && <p className="top-line">{line}</p>}
          </div>
          {live.status === "loading" ? (
            <LoadingPane label={t("loading")} />
          ) : !page ? (
            <Broken icon={Shield} title={t("broken")} again={again} />
          ) : !page.entries.length ? (
            narrowed ? (
              <EmptyState icon={Search} title={t("noMatch.title")} body={t("noMatch.body")}>
                <button type="button" className="account-change" onClick={() => go({ kind: null, who: null, did: null })}>
                  {t("noMatch.do")}
                </button>
              </EmptyState>
            ) : (
              <EmptyState
                icon={Shield}
                title={t("none.title")}
                body={t("none.body")}
                points={[
                  { icon: Eye, text: t("none.read") },
                  { icon: Pencil, text: t("none.write") },
                  { icon: Lock, text: t("none.signIn") },
                ]}
              >
                {period !== PERIODS.at(-1) && (
                  <button type="button" className="account-change" onClick={() => go({ days: PERIODS.at(-1)! })}>
                    {t("none.do", { count: Number(PERIODS.at(-1)) })}
                  </button>
                )}
              </EmptyState>
            )
          ) : (
            <>
              <div className="log-scroll">
                {byDay(page.entries).map(({ day, entries }) => (
                  <section key={day} aria-label={dayName(day)}>
                    <h2 className="log-day">{dayName(day)}</h2>
                    <ul className="log-entries">
                      {entries.map((e) => (
                        <li key={e.auditEntryId} className="log-entry">
                          <b className="day-row-at">{clock.time(e.occurredAt)}</b>
                          <div className="log-text">
                            <p className="log-sentence">
                              <b>{e.actorPersonId ? e.actorName : t("nobody")}</b> <span>{did(e.action, e)}</span>
                            </p>
                            <Changed changes={e.changes ?? []} />
                            {e.reason && <p className="log-reason">{t("reason", { reason: e.reason })}</p>}
                            <p className="log-more">
                              <span>
                                {[
                                  e.actorPersonId && t(`role.${e.actorRole}`, { defaultValue: t("role.other") }),
                                  !inSentence(e) && unitName(e.clinicId),
                                ]
                                  .filter(Boolean)
                                  .join(", ")}
                              </span>
                              <span>{t(`kind.${e.kind}`)}</span>
                              {e.kind !== "SIGN_IN" && (
                                <span>{e.patientCount ? t("patients", { count: e.patientCount }) : t("noPatients")}</span>
                              )}
                              <span>{fromWhere(t, e)}</span>
                            </p>
                            <Flags flags={e.flags} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              {(at > 0 || page.nextCursor) && (
                <Pager
                  first={at * PAGE_ROWS + 1}
                  last={at * PAGE_ROWS + page.entries.length}
                  total={page.count}
                  page={at}
                  pages={Math.max(1, Math.ceil(page.count / PAGE_ROWS))}
                  hasNext={Boolean(page.nextCursor)}
                  onPrevious={() => setWalk({ filters, cursors: cursors.slice(0, -1) })}
                  onNext={() => page.nextCursor && setWalk({ filters, cursors: [...cursors, page.nextCursor] })}
                />
              )}
            </>
          )}
          {!wide && rules}
        </section>
      </div>
      <Snackbar message={told} onDone={() => setTold(null)} />
    </>
  );
}

const CHANGES_SAID = 3;

/** What was changed, from what to what. */
function Changed({ changes }: { changes: Change[] }) {
  const { t } = useTranslation("audit");
  if (!changes.length) return null;
  const said = (field: string, value: unknown) => {
    const words = plain(value);
    if (words === null) return null;
    if (words === "") return t("changed.nothing");
    if (typeof words === "boolean") return t(words ? "changed.yes" : "changed.no");
    if (field !== "roles" && field !== "status") return String(words);
    const group = field === "roles" ? "role" : "status";
    return String(words)
      .split(", ")
      .map((id) => t(`${group}.${id}`, { defaultValue: id }))
      .join(", ");
  };
  const lines = changes.slice(0, CHANGES_SAID).map(({ field, before, after }) => {
    const name = t(`field.${field}`, { defaultValue: fieldWords(field) });
    const [was, is] = [said(field, before), said(field, after)];
    return was === null || is === null ? t("changed.only", { field: name }) : t("changed.line", { field: name, before: was, after: is });
  });
  return (
    <p className="log-reason">
      {lines.join("; ")}
      {changes.length > CHANGES_SAID && ` ${t("changed.more", { count: changes.length - CHANGES_SAID })}`}
    </p>
  );
}

function Flags({ flags }: { flags: string[] }) {
  const { t } = useTranslation("audit");
  if (!flags.length) return null;
  return (
    <p className="hospital-flags">
      {flags.map((flag) => (
        <span key={flag} className="hospital-flag">
          {t(`flag.${flag}`, { defaultValue: flag })}
        </span>
      ))}
    </p>
  );
}

interface ChangeGroup {
  actorPersonId: string;
  actorName: string;
  actorRole: string | null;
  cancellations: number;
  reschedules: number;
  /** Patients whose visit lost its time to a clinician's time off. */
  disrupted?: number;
  flagged: number;
  changes: {
    auditEntryId: string;
    occurredAt: string;
    action: string;
    /** None for time off, which may take many visits at once. */
    appointmentId: string | null;
    patients?: number;
    reason: string | null;
    flags: string[];
  }[];
}

/**
 * Every visit staff moved, cancelled or left without a time in a week, by who
 * did it, the flagged first (FR-STF-13). Read-only, from the audit trail.
 */
function WeekChanges({ views }: { views: ReactNode }) {
  const { t, did } = useDid();
  const { i18n } = useTranslation();
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { params, go } = useAddress();
  const thisWeek = mondayOf(today());
  const asked = params.get("week");
  const week = isDate(asked) && asked < thisWeek ? mondayOf(asked) : thisWeek;
  const toWeek = (day: string) => go({ week: mondayOf(day) >= thisWeek ? null : mondayOf(day) });
  const { live, again } = useLive<{ actors: ChangeGroup[]; total: number; flagged: number }>(`/audit/changes?week=${week}`, SLOW);
  const found = live.status === "ready" ? live.data : null;
  const pages = usePages(found?.actors ?? [], PAGE_ROWS, week);
  const text =
    week === thisWeek
      ? t("week.this")
      : t("week.range", { from: dayShort(noonOf(week), lng), to: dayShort(noonOf(shiftDate(week, 6)), lng) });

  return (
    <>
      <PageTop
        title={t("title")}
        wide
        under={<PickDay value={week} last={thisWeek} text={text} label={`${t("week.pick")}: ${text}`} onPick={toWeek} />}
        tools={
          <Steps back={t("week.back")} next={t("week.next")} atEnd={week >= thisWeek} onStep={(by) => toWeek(shiftDate(week, 7 * by))} />
        }
      />
      {!found?.actors.length && views}
      {live.status === "loading" ? (
        <LoadingPane label={t("week.loading")} />
      ) : !found ? (
        <Broken icon={Calendar} title={t("week.broken")} again={again} />
      ) : !found.actors.length ? (
        <EmptyState icon={Calendar} title={t(week === thisWeek ? "week.none" : "week.noneThen")} body={t("week.noneBody")}>
          <button type="button" className="account-change" onClick={() => toWeek(week === thisWeek ? shiftDate(week, -7) : thisWeek)}>
            {t(week === thisWeek ? "week.before" : "week.now")}
          </button>
        </EmptyState>
      ) : (
        <div className="log-cols">
          <aside className="log-aside" aria-label={t("summary")}>
            <Bars
              late
              title={t("week.chart")}
              note={t("week.chartNote")}
              rows={found.actors.map((a) => ({
                id: a.actorPersonId,
                label: a.actorName,
                parts: [
                  { label: t("week.moved"), color: "var(--blue-700)", value: a.reschedules },
                  { label: t("week.cancelled"), color: "#f59e0b", value: a.cancellations },
                  { label: t("week.disrupted"), color: "#dc2626", value: a.disrupted ?? 0 },
                ],
              }))}
            />
          </aside>
          <section className="log-main" aria-label={t("view.changes")}>
            <div className="log-parts log-parts-kept">
              {views}
              <p className="top-line">
                <strong>{t("week.total", { count: found.total })}</strong>,{" "}
                {found.flagged ? <strong className="said-wait">{t("week.flagged", { count: found.flagged })}</strong> : t("noneFlagged")}
              </p>
            </div>
            <p className="log-foot">{t(found.flagged ? "week.why" : "week.said")}</p>
            <div className="log-scroll">
              {pages.shown.map((group) => (
                <section key={group.actorPersonId} aria-label={group.actorName}>
                  <div className="log-person">
                    <span>
                      <h2>{group.actorName}</h2>
                      {[
                        t(`role.${group.actorRole}`, { defaultValue: t("role.other") }),
                        group.reschedules > 0 && t("week.movedCount", { count: group.reschedules }),
                        group.cancellations > 0 && t("week.cancelledCount", { count: group.cancellations }),
                        (group.disrupted ?? 0) > 0 && t("week.disruptedCount", { count: group.disrupted }),
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  </div>
                  <ul className="log-entries">
                    {group.changes.map((change) => {
                      const said = (
                        <span className="open-row-said">
                          <b>{capital(did(change.action))}</b>
                          <span>{t("week.at", { day: dayShort(change.occurredAt, lng), time: clock.time(change.occurredAt) })}</span>
                          <span className="log-reason">{change.reason ? t("reason", { reason: change.reason }) : t("noReason")}</span>
                          {!change.appointmentId && <span>{t("week.disruptedCount", { count: change.patients ?? 0 })}</span>}
                          <Flags flags={change.flags} />
                        </span>
                      );
                      return (
                        <li key={change.auditEntryId}>
                          {change.appointmentId ? (
                            <Link className="open-row" to={`/console/visits/${encodeURIComponent(change.appointmentId)}`}>
                              {said}
                              <ChevronRight size={20} />
                            </Link>
                          ) : (
                            <div className="open-row log-shut">{said}</div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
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
          </section>
        </div>
      )}
    </>
  );
}
