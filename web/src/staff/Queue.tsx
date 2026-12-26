/**
 * The outpatient queue, for the desk, the doctors and the unit manager
 * (FR-BKG-10, FR-BKG-13, ADR 0022; redesigned 2026-12-24).
 *
 * One card says what to do next: call this patient, wait for that one, or
 * invite someone. What a call costs is on it before the press. Under or beside
 * it, everyone still to be called is a card each, in the order their places
 * were taken, online and walk-in together. On a phone the call leads and the
 * session's own figures and rules are a tab; on a wide screen they stay open.
 *
 * The fortnight's sessions are the last tab of the head (QueueSessions.tsx),
 * and the forms are sheets (QueueSheets.tsx).
 */

import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";

import { api, type Me } from "../api/client";
import { startPolling } from "../api/network";
import { useSession } from "../auth/session";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Bell, Calendar, Check, Phone, Search, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { SelectMenu } from "../components/Pickers";
import { staffFailure } from "../components/refusals";
import { rank } from "../components/SearchSuggest";
import { MATRIX } from "../generated/permissions";
import { useTier } from "../layout/fit";
import { clock, feeText, offeredAt } from "../patient/data";
import { doctor, fullName, noShowDue, patientName, roleOf, saidState, useStaffData } from "./data";
import { phoneShown } from "./Patients";
import { Broken, PeopleHead, PeopleSearch } from "./people";
import { type Fix, PutRight, undoOf } from "./PutRight";
import { QueueRulesDialog, useRuleWords } from "./QueueRules";
import { QueueSessions } from "./QueueSessions";
import { AskSheet, DoctorsSheet, PublishSheet, WalkInSheet } from "./QueueSheets";
import {
  type DeskFee,
  groupOf,
  type LiveQueue,
  marksOf,
  minutesLeft,
  type Next,
  nextOf,
  perHour,
  progressOf,
  type Session,
  sortQueue,
  type Ticket,
} from "./queueView";
import { Snackbar } from "./Snackbar";

/** How often the queue is read again while it is on screen: more than one person works it. */
const REFRESH_MS = 30_000;
/** How often the time left of a hold is worked out again. */
const TICK_MS = 15_000;

type Show = "line" | "here" | "with" | "done" | "session";
const SHOWS: readonly Show[] = ["line", "here", "with", "done", "session"];

type Asking =
  | { kind: "urgent"; appointmentId: string; name: string }
  | { kind: "fix"; fix: Fix; ticket: Ticket; name: string }
  | { kind: "override" }
  | { kind: "confirm" }
  | { kind: "walk-in" }
  | { kind: "publish" }
  | { kind: "session-rules" }
  | { kind: "doctors" }
  | { kind: "unit-rules" };

const can = (role: string, permission: keyof typeof MATRIX) => (MATRIX[permission] as Record<string, string>)[role] !== "none";

export function QueuePage() {
  const { state } = useSession();
  // Seen once this session, "/console" is the schedule again (StaffShell).
  useEffect(() => {
    try {
      sessionStorage.setItem("atria.queue", "1");
    } catch {
      // Without storage StaffShell keeps the schedule as the landing.
    }
  }, []);
  if (state.status !== "signed-in") return null;
  if (!state.me.clinicId) return <Navigate to="/console" replace />;
  return <Queue me={state.me} clinicId={state.me.clinicId} />;
}

function Queue({ me, clinicId }: { me: Me; clinicId: string }) {
  const { t } = useTranslation("queue");
  const role = roleOf(me);
  const phone = useTier() === "mobile";
  const { state: directory } = useStaffData();
  const [params, setParams] = useSearchParams();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [broken, setBroken] = useState(false);
  const [fresh, setFresh] = useState(0);
  const [said, setSaid] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    api<{ sessions: Session[] }>(`/clinics/${encodeURIComponent(clinicId)}/sessions`)
      .then((found) => {
        if (!live) return;
        setSessions(found.sessions);
        setBroken(false);
      })
      .catch(() => live && setBroken(true));
    return () => {
      live = false;
    };
  }, [clinicId, fresh]);

  function go(next: Record<string, string | null>) {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value === null) merged.delete(key);
      else merged.set(key, value);
    }
    setParams(merged, { replace: true });
  }
  const reload = useCallback(() => setFresh((n) => n + 1), []);
  const done = useCallback(
    (message: string) => {
      setSaid(message);
      setAsking(null);
      navigator.vibrate?.(12);
      reload();
    },
    [reload],
  );

  const today = clock.isoDate(new Date());
  const todays = (sessions ?? []).filter((s) => s.sessionDate === today);
  const session =
    todays.find((s) => s.sessionId === params.get("session")) ?? todays.find((s) => s.status !== "CLOSED") ?? todays[0] ?? undefined;
  const planning = params.get("view") === "sessions";
  const publishes = can(role, "session.publish");
  const unit = directory.status === "ready" ? directory.data.clinics.find((c) => c.clinicId === clinicId) : undefined;
  const publish = { text: t("publish.open"), short: t("publish.short"), run: () => setAsking({ kind: "publish" }) };
  const adds = !planning && !!session && session.status !== "CLOSED" && can(role, "queue.add_walk_in");

  const search = !planning && session && <PeopleSearch value={query} onChange={setQuery} label={t("search")} />;
  const views = (
    <div className="desk-tabs qd-views" role="group" aria-label={t("views")}>
      {(todays.length ? todays : [null]).map((s) => {
        const on = !planning && s?.sessionId === session?.sessionId;
        return (
          <RippleButton
            key={s?.sessionId ?? "today"}
            className={`desk-tab${on ? " desk-tab-on" : ""}`}
            aria-pressed={on}
            onClick={() => go({ view: null, session: s?.sessionId ?? null, show: null })}
          >
            {s ? t(`part.${s.partOfDay}`) : t("today")}
          </RippleButton>
        );
      })}
      <RippleButton
        className={`desk-tab${planning ? " desk-tab-on" : ""}`}
        aria-pressed={planning}
        onClick={() => go({ view: "sessions", show: null })}
      >
        {t("sessions.tab")}
      </RippleButton>
    </div>
  );

  return (
    <div className="desk people qd">
      <PeopleHead
        title={t("title")}
        phone={phone}
        add={
          planning
            ? publishes
              ? publish
              : undefined
            : adds
              ? { text: t("walkIn.open"), short: t("walkIn.short"), run: () => setAsking({ kind: "walk-in" }) }
              : undefined
        }
        search={phone ? views : search || <span className="desk-gap" />}
      >
        {views}
      </PeopleHead>

      {broken && !sessions ? (
        <Broken icon={Calendar} title={t("broken.sessions")} again={reload} />
      ) : !sessions ? (
        <LoadingPane label={t("loading")} />
      ) : planning ? (
        <QueueSessions
          sessions={sessions}
          closes={publishes}
          staffs={can(role, "session.disrupt")}
          onDone={done}
          onPublish={publishes ? publish.run : undefined}
          onRules={can(role, "queue.configure") ? () => setAsking({ kind: "unit-rules" }) : undefined}
        />
      ) : session ? (
        <Live
          key={session.sessionId}
          me={me}
          session={session}
          fresh={fresh}
          asking={asking}
          ask={setAsking}
          onDone={done}
          show={(params.get("show") as Show | null) ?? "line"}
          onShow={(show) => go({ show: show === "line" ? null : show })}
          words={query.trim()}
          search={phone ? search : null}
        />
      ) : (
        <EmptyState icon={Calendar} title={t("none.title")} body={t(publishes ? "none.publish" : "none.wait")}>
          <span className="desk-empty-acts">
            {publishes && (
              <button type="button" className="account-change" onClick={publish.run}>
                {publish.text}
              </button>
            )}
            {sessions.length > 0 && (
              <button type="button" className="account-change" onClick={() => go({ view: "sessions" })}>
                {t("none.coming")}
              </button>
            )}
          </span>
        </EmptyState>
      )}

      {asking?.kind === "publish" && <PublishSheet clinicId={clinicId} onClose={() => setAsking(null)} onDone={done} />}
      {asking?.kind === "unit-rules" && (
        <QueueRulesDialog
          level="unit"
          path={`/clinics/${encodeURIComponent(clinicId)}/queue-policy`}
          title={t("rules.unitTitle", { unit: unit?.name ?? t("rules.thisUnit") })}
          onClose={() => setAsking(null)}
          onDone={done}
        />
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}

/** One session as it runs. */
function Live({
  me,
  session,
  fresh,
  asking,
  ask,
  onDone,
  show: asked,
  onShow,
  words,
  search,
}: {
  me: Me;
  session: Session;
  /** Counts what was done on the page, so the queue is read again after each. */
  fresh: number;
  asking: Asking | null;
  ask: (asking: Asking | null) => void;
  onDone: (message: string) => void;
  show: Show;
  onShow: (show: Show) => void;
  words: string;
  search: ReactNode;
}) {
  const { t } = useTranslation("queue");
  const { t: tv } = useTranslation("visitPage");
  const role = roleOf(me);
  const wide = useTier() === "desktop";
  const navigate = useNavigate();
  const { state: directory } = useStaffData();
  const { sessionId } = session;
  const [queue, setQueue] = useState<LiveQueue | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const every = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(every);
  }, []);
  useEffect(() => {
    let live = true;
    const read = () =>
      api<LiveQueue>(`/sessions/${encodeURIComponent(sessionId)}/queue`).then((data) => {
        if (!live) return;
        setQueue(data);
        setNow(Date.now());
        setBroken(false);
      });
    read().catch(() => live && setBroken(true));
    // The queue moves while the desk watches it. Paused offline or in a hidden tab (audit F16).
    const stop = startPolling(read, REFRESH_MS);
    return () => {
      live = false;
      stop();
    };
  }, [sessionId, fresh, again]);

  const doctors = useMemo(
    () => (directory.status === "ready" ? directory.data.clinicians.filter((c) => c.clinicId === me.clinicId) : []),
    [directory, me.clinicId],
  );
  const places = useMemo(() => sortQueue(queue?.appointments ?? []), [queue]);
  const iAmDoctor = role === "CLINICIAN";
  const closes = iAmDoctor || role === "CLINIC_MANAGER";
  const chosen = doctors.some((d) => d.clinicianProfileId === doctorId) ? doctorId : null;
  const named = (ticket: Ticket) => fullName(patientName(queue?.patients ?? {}, ticket), t("patient"));
  const nameOf = (appointmentId: string) => {
    const ticket = places.all.find((a) => a.appointmentId === appointmentId);
    return ticket ? named(ticket) : t("aPatient");
  };
  const doctorOf = (ticket: Ticket) => {
    const found = doctors.find((d) => d.clinicianProfileId === ticket.clinicianProfileId);
    return found ? doctor(found) : null;
  };

  async function step(path: string, message: string, body?: unknown, settle?: (queue: LiveQueue) => LiveQueue) {
    setBusy(path);
    setFailure(null);
    try {
      await api(path, { method: "POST", ...(body ? { json: body } : {}) });
      // Shown at once, so the next call is ready without waiting for the queue
      // to be read again (audit 2026-10-05); the read then confirms it.
      if (settle) setQueue((shown) => (shown ? settle(shown) : shown));
      onDone(message);
    } catch (caught) {
      ask(null);
      setFailure(staffFailure(tv, caught, t("failed")));
      // Refused or unanswered, the queue is not what this page thought: read it again.
      setAgain((n) => n + 1);
    } finally {
      setBusy(null);
    }
  }
  const call = (extra?: { overrideHold: true; reason: string }) =>
    step(`/sessions/${sessionId}/next`, t("said.called"), iAmDoctor ? extra : { clinicianProfileId: chosen, ...extra });
  const settled = (ticket: Ticket, state: string) => (shown: LiveQueue) => ({
    ...shown,
    appointments: shown.appointments.map((a) => (a.appointmentId === ticket.appointmentId ? { ...a, state } : a)),
  });

  const show: Show = !SHOWS.includes(asked) || (wide && asked === "session") ? "line" : asked;
  const listed = words
    ? places.all.filter((a) => rank(`${named(a)} ${a.reference} ${a.position ?? ""}`, words) > 0)
    : show === "session"
      ? []
      : places[show];
  const pages = usePages(listed, PAGE_ROWS, `${show}|${words}`);

  if (!queue)
    return broken ? (
      <Broken icon={Users} title={t("broken.queue")} again={() => setAgain((n) => n + 1)} />
    ) : (
      <LoadingPane label={t("loading")} />
    );

  const next = nextOf(queue);
  const mine = iAmDoctor ? places.with.filter((a) => a.clinicianProfileId === me.staffId) : [];
  const marksUrgent = can(role, "queue.mark_urgent");
  const staffsIt = can(role, "session.disrupt") && session.status !== "CLOSED";
  const answers = can(role, "queue.reply_invite") && session.status !== "CLOSED";
  const tunes = can(role, "queue.tune_session") && session.status !== "CLOSED" && !!queue.policy;
  const panels = (
    <>
      <Progress queue={queue} onDoctors={staffsIt ? () => ask({ kind: "doctors" }) : undefined} />
      {tunes && <RulesNow queue={queue} onChange={() => ask({ kind: "session-rules" })} />}
    </>
  );
  // A clinician reads their own patients' visits only (appointment.read), so
  // the others' cards open nothing rather than a page that says no.
  const readable = (ticket: Ticket) => !iAmDoctor || ticket.clinicianProfileId === me.staffId;
  const openable = (appointmentId: string) => {
    const ticket = places.all.find((a) => a.appointmentId === appointmentId);
    return !ticket || readable(ticket);
  };
  const open = (ticket: Ticket) => navigate(`/console/visits/${ticket.appointmentId}?date=${session.sessionDate}`);
  // A missed place is not put back in a closed session: there is no line left to wait in.
  const undoable = (ticket: Ticket) =>
    session.status === "CLOSED"
      ? null
      : undoOf(ticket, { checkIn: can(role, "appointment.check_in"), noShow: can(role, "appointment.mark_no_show") });
  const finish = (ticket: Ticket) =>
    void step(
      `/appointments/${ticket.appointmentId}/complete`,
      t("said.finished", { name: named(ticket) }),
      undefined,
      settled(ticket, "COMPLETED"),
    );

  return (
    <>
      {failure && <Notice tone="error">{failure}</Notice>}
      {next.kind === "nobody" ? (
        <EmptyState icon={Users} title={t("nobody.title")} body={t(session.status === "CLOSED" ? "nobody.closed" : "nobody.body")}>
          {session.status !== "CLOSED" && (
            <span className="desk-empty-acts">
              {can(role, "queue.add_walk_in") && (
                <button type="button" className="account-change" onClick={() => ask({ kind: "walk-in" })}>
                  {t("walkIn.open")}
                </button>
              )}
              {tunes && (
                <button type="button" className="account-change" onClick={() => ask({ kind: "session-rules" })}>
                  {t("rules.today")}
                </button>
              )}
            </span>
          )}
        </EmptyState>
      ) : (
        <div className="desk-cols">
          <section className="desk-list" aria-label={t("list")}>
            {search}
            {!words && (
              <div className="desk-tabs" role="group" aria-label={t("filters")}>
                {SHOWS.filter((id) => !(wide && id === "session")).map((id) => (
                  <RippleButton
                    key={id}
                    className={`desk-tab${show === id ? " desk-tab-on" : ""}`}
                    aria-pressed={show === id}
                    onClick={() => onShow(id)}
                  >
                    {t(`show.${id}`)} {id !== "session" && <span className="desk-count">{places[id].length}</span>}
                  </RippleButton>
                ))}
              </div>
            )}
            {show === "session" && !words ? (
              <div className="qd-panels">{panels}</div>
            ) : listed.length ? (
              <>
                <ul className="desk-cards" aria-label={t("list")}>
                  {pages.shown.map((ticket) => (
                    <Place
                      key={ticket.appointmentId}
                      ticket={ticket}
                      name={named(ticket)}
                      doctor={doctorOf(ticket)}
                      next={next.kind === "call" && next.ticket === ticket}
                      busy={busy}
                      onOpen={readable(ticket) ? () => open(ticket) : undefined}
                      onArrive={
                        ["BOOKED", "CONFIRMED"].includes(ticket.state)
                          ? () =>
                              void step(
                                `/appointments/${ticket.appointmentId}/arrive`,
                                t("said.arrived", { name: named(ticket) }),
                                undefined,
                                settled(ticket, "ARRIVED"),
                              )
                          : undefined
                      }
                      onUrgent={
                        marksUrgent && ["BOOKED", "CONFIRMED", "ARRIVED"].includes(ticket.state)
                          ? () =>
                              ticket.urgent
                                ? void step(`/appointments/${ticket.appointmentId}/urgent`, t("said.cleared", { name: named(ticket) }), {
                                    urgent: false,
                                  })
                                : ask({ kind: "urgent", appointmentId: ticket.appointmentId, name: named(ticket) })
                          : undefined
                      }
                      onFinish={closes && ticket.state === "IN_CONSULTATION" && readable(ticket) ? () => finish(ticket) : undefined}
                      onLeft={
                        (ticket.state === "ARRIVED" && can(role, "appointment.check_in")) ||
                        (closes && ticket.state === "IN_CONSULTATION" && readable(ticket))
                          ? () => ask({ kind: "fix", fix: "left", ticket, name: named(ticket) })
                          : undefined
                      }
                      undo={undoable(ticket)}
                      onUndo={(fix) => ask({ kind: "fix", fix, ticket, name: named(ticket) })}
                      onAbsent={
                        can(role, "appointment.mark_no_show") && noShowDue(ticket, now)
                          ? () =>
                              void step(
                                `/appointments/${ticket.appointmentId}/no-show`,
                                t("said.absent", { name: named(ticket) }),
                                undefined,
                                settled(ticket, "NO_SHOW"),
                              )
                          : undefined
                      }
                      onInvited={
                        answers && ticket.invite?.status === "open" && ["BOOKED", "CONFIRMED"].includes(ticket.state)
                          ? (answer) =>
                              void step(
                                `/appointments/${ticket.appointmentId}/invite-reply`,
                                t(answer === "YES" ? "said.coming" : "said.notComing", { name: named(ticket) }),
                                { answer },
                              )
                          : undefined
                      }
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
                {session.status !== "CLOSED" && can(role, "queue.add_walk_in") && (
                  <button type="button" className="account-change" onClick={() => ask({ kind: "walk-in" })}>
                    {t("walkIn.open")}
                  </button>
                )}
              </EmptyState>
            ) : (
              <EmptyState icon={show === "done" ? Check : Users} title={t(`empty.${show}.title`)} body={t(`empty.${show}.body`)} />
            )}
          </section>

          <aside className="desk-open" aria-label={t("now.label")}>
            {mine.map((ticket) => (
              <section key={ticket.appointmentId} className="qd-mine" aria-label={t("mine.label")}>
                <span>
                  {t("mine.label")}
                  <b>{named(ticket)}</b>
                  <Link to={`/console/visits/${ticket.appointmentId}?date=${session.sessionDate}`}>{t("openVisit")}</Link>
                </span>
                <RippleButton className="people-pill people-pill-main" disabled={busy !== null} onClick={() => finish(ticket)}>
                  <Check size={18} />
                  {t("finish")}
                </RippleButton>
              </section>
            ))}
            <Now
              next={next}
              queue={queue}
              now={now}
              nameOf={nameOf}
              openVisit={(id) => (openable(id) ? `/console/visits/${id}?date=${session.sessionDate}` : null)}
              invites={
                can(role, "queue.invite") && session.status !== "CLOSED" && queue.invites ? (
                  <Invite
                    outlook={queue.invites}
                    busy={busy !== null}
                    onSend={(count) => void step(`/sessions/${sessionId}/invites`, t("said.invited", { count }), {})}
                  />
                ) : null
              }
            >
              {(next.kind === "call" || next.kind === "held") && can(role, "queue.assign_next") && (
                <>
                  {!iAmDoctor && (
                    <SelectMenu
                      className="qd-doctor"
                      label={t("doctor.label")}
                      placeholder={doctors.length ? t("doctor.choose") : t("doctor.none")}
                      disabled={doctors.length === 0}
                      value={chosen}
                      width={300}
                      options={doctors.map((d) => {
                        const seeing = places.with.find((a) => a.clinicianProfileId === d.clinicianProfileId);
                        return {
                          id: d.clinicianProfileId,
                          label: doctor(d),
                          hint: seeing ? t("doctor.with", { name: named(seeing) }) : t("doctor.free"),
                        };
                      })}
                      onChange={setDoctorId}
                    />
                  )}
                  {next.kind === "call" ? (
                    <RippleButton
                      className="care-action care-action-main"
                      disabled={busy !== null || (!iAmDoctor && !chosen)}
                      aria-busy={busy === `/sessions/${sessionId}/next` || undefined}
                      onClick={() => (next.breach ? ask({ kind: "confirm" }) : void call())}
                    >
                      <Bell size={19} />
                      <b>{t(iAmDoctor ? "call.mine" : "call.next")}</b>
                    </RippleButton>
                  ) : (
                    next.canCall && (
                      <RippleButton
                        className="care-action"
                        disabled={busy !== null || (!iAmDoctor && !chosen)}
                        onClick={() => ask({ kind: "override" })}
                      >
                        <b>{t("call.anyway")}</b>
                      </RippleButton>
                    )
                  )}
                </>
              )}
            </Now>
            {wide && panels}
          </aside>
        </div>
      )}

      {asking?.kind === "urgent" && (
        <AskSheet
          title={t("urgent.title", { name: asking.name })}
          lede={t("urgent.lede")}
          go={t("urgent.go")}
          onClose={() => ask(null)}
          onGo={(reason) => step(`/appointments/${asking.appointmentId}/urgent`, t("said.urgent", { name: asking.name }), { reason })}
        />
      )}
      {asking?.kind === "fix" && (
        <PutRight fix={asking.fix} visit={asking.ticket} name={asking.name} onClose={() => ask(null)} onDone={onDone} />
      )}
      {asking?.kind === "override" && (
        <AskSheet
          title={t("override.title")}
          lede={t("override.lede")}
          go={t("call.anyway")}
          onClose={() => ask(null)}
          onGo={(reason) => call({ overrideHold: true, reason })}
        />
      )}
      {asking?.kind === "confirm" && next.kind === "call" && (
        <AskSheet
          title={t("breach.title")}
          lede={t("breach.lede", { count: next.minutes ?? 0 })}
          go={t("breach.go")}
          reason={false}
          onClose={() => ask(null)}
          onGo={() => call()}
        />
      )}
      {asking?.kind === "session-rules" && queue.policy && (
        <QueueRulesDialog
          level="session"
          path={`/sessions/${encodeURIComponent(sessionId)}/policy`}
          title={t("rules.sessionTitle")}
          initial={queue.policy}
          onClose={() => ask(null)}
          onDone={onDone}
        />
      )}
      {asking?.kind === "doctors" && <DoctorsSheet session={session} onClose={() => ask(null)} onDone={onDone} />}
      {asking?.kind === "walk-in" && (
        <WalkInSheet
          sessionId={sessionId}
          today={session.sessionDate <= clock.isoDate(new Date(now))}
          registers={can(role, "patient.create")}
          fee={queue.walkInFee ? (feeOf(queue.walkInFee) ?? t("fee.free")) : null}
          onClose={() => ask(null)}
          onDone={onDone}
        />
      )}
    </>
  );
}

/** The amount in words, or nothing when it is free. Nothing is collected in Atria. */
const feeOf = (fee: DeskFee) => (fee.amountMinor === 0 ? null : feeText({ feeAmountMinor: fee.amountMinor, feeCurrency: fee.currency }));

const span = (ticket: Ticket) => ({
  from: clock.time(ticket.arrivalWindowStart ?? ticket.startAt),
  to: clock.time(ticket.arrivalWindowEnd ?? ticket.endAt),
});

/** What to do next, and what it costs whom, before anything is pressed. */
function Now({
  next,
  queue,
  now,
  nameOf,
  openVisit,
  invites,
  children,
}: {
  next: Next;
  queue: LiveQueue;
  now: number;
  nameOf: (appointmentId: string) => string;
  /** Where a visit opens, or nothing for one this person may not read. */
  openVisit: (appointmentId: string) => string | null;
  /** Asking someone to come earlier, for those who may. */
  invites: ReactNode;
  /** The call itself. */
  children: ReactNode;
}) {
  const { t } = useTranslation("queue");
  const heldVisit = next.kind === "held" ? openVisit(next.appointmentId) : null;
  if (next.kind === "finished" || next.kind === "nobody")
    return (
      <section className="care-next desk-next qd-now" aria-label={t("now.label")}>
        <p className="care-eyebrow">{t("now.finished").toUpperCase()}</p>
        <h2>{t("now.finishedTitle")}</h2>
        <p className="care-where">{t(queue.status === "CLOSED" ? "now.finishedClosed" : "now.finishedBody")}</p>
      </section>
    );
  if (next.kind === "held") {
    const left = minutesLeft(next.until, now);
    return (
      <section className="care-next desk-next qd-now" aria-label={t("now.label")}>
        <p className="care-eyebrow">
          {(!next.running ? t("now.heldNext") : left > 0 ? t("now.held", { count: left }) : t("now.heldEnding")).toUpperCase()}
        </p>
        <h2>{nameOf(next.appointmentId)}</h2>
        <p className="care-who">{t("now.heldFor", { place: next.position })}</p>
        <p className="care-reminder">
          <Phone size={17} />
          <span>
            {t(next.running ? "now.phone" : "now.phoneSoon")}{" "}
            {queue.heldPhone ? (
              <a className="qd-call" href={`tel:${queue.heldPhone}`}>
                {phoneShown(queue.heldPhone)}
              </a>
            ) : (
              t("now.noPhone")
            )}
          </span>
        </p>
        <div className="care-actions">
          {children}
          {heldVisit && (
            <Link className="care-action" to={heldVisit}>
              <b>{t("openVisit")}</b>
            </Link>
          )}
        </div>
      </section>
    );
  }
  const { ticket } = next;
  const times = span(ticket);
  return (
    <section className="care-next desk-next qd-now" aria-label={t("now.label")}>
      <p className="care-eyebrow">{t(next.kind === "absent" ? "now.absent" : ticket.urgent ? "now.urgent" : "now.call").toUpperCase()}</p>
      <h2>{nameOf(ticket.appointmentId)}</h2>
      <p className="care-who">
        {next.kind === "absent"
          ? t("now.expected", { place: ticket.position, ...times })
          : t("now.here", { place: ticket.position, channel: t(`channel.${ticket.channel ?? "ONLINE"}`) })}
      </p>
      {next.kind === "call" && next.passes.length > 0 && (
        <p className="care-reminder">
          <span>
            {t(next.passes.length > 1 ? "now.passesMany" : "now.passes", {
              names: next.passes
                .map((p) =>
                  t(p.windowEnd ? "now.passed" : "now.passedPlain", {
                    name: nameOf(p.appointmentId),
                    place: p.position,
                    at: p.windowEnd ? clock.time(p.windowEnd) : "",
                  }),
                )
                .join(", "),
            })}{" "}
            {next.breach && t("now.breach", { count: next.minutes ?? 0 })}
          </span>
        </p>
      )}
      {next.kind === "absent" ? invites : <div className="care-actions">{children}</div>}
    </section>
  );
}

/** Nobody is here: those expected can be asked to come sooner. Nobody loses a place by it. */
function Invite({ outlook, busy, onSend }: { outlook: NonNullable<LiveQueue["invites"]>; busy: boolean; onSend: (count: number) => void }) {
  const { t } = useTranslation("queue");
  const count = outlook.eligible.length;
  return (
    <>
      <p className="care-reminder">
        {count > 0
          ? t("invite.can", { count, minutes: outlook.openMinutes })
          : outlook.open > 0
            ? t("invite.out", { count: outlook.open })
            : t("invite.cannot")}
      </p>
      <div className="care-actions">
        <RippleButton className="care-action care-action-main" disabled={busy || count === 0} onClick={() => onSend(count)}>
          <Bell size={19} />
          <b>{t("invite.go")}</b>
        </RippleButton>
      </div>
    </>
  );
}

/** Those a doctor did see: anyone else who is done was not "seen by" the one named. */
const ATTENDED = ["COMPLETED", "AWAITING_FEEDBACK"];

/** One place in the queue. The card opens the visit; what is recorded about it is a button beside. */
function Place({
  ticket,
  name,
  doctor: seenBy,
  next,
  busy,
  onOpen,
  onArrive,
  onUrgent,
  onFinish,
  onAbsent,
  onLeft,
  undo,
  onUndo,
  onInvited,
}: {
  ticket: Ticket;
  name: string;
  doctor: string | null;
  next: boolean;
  busy: string | null;
  /** Nothing for a visit this person may not read. */
  onOpen?: () => void;
  onArrive?: () => void;
  onUrgent?: () => void;
  onFinish?: () => void;
  /** Nobody came, once the grace after their time has passed. */
  onAbsent?: () => void;
  /** They were here, and went before anyone saw them. */
  onLeft?: () => void;
  /** What was recorded about them today and can be taken back. */
  undo: Fix | null;
  onUndo: (fix: Fix) => void;
  /** They were asked to come earlier, and told the desk rather than the page. */
  onInvited?: (answer: "YES" | "NO") => void;
}) {
  const { t } = useTranslation("queue");
  const group = groupOf(ticket);
  const fee = ticket.fee ? (feeOf(ticket.fee) ? t("fee.amount", { amount: feeOf(ticket.fee) }) : t("fee.free")) : null;
  const card = (inside: ReactNode) =>
    onOpen ? (
      <RippleButton className="qd-open" onClick={onOpen}>
        {inside}
      </RippleButton>
    ) : (
      <div className="qd-open qd-still">{inside}</div>
    );
  return (
    <li className={`desk-card qd-card${next ? " desk-card-on" : ""}${group === "done" ? " desk-card-done" : ""}`}>
      {card(
        <>
          <span className="qd-place">
            <span className="visually-hidden">{t("place")} </span>
            {ticket.position}
          </span>
          <span className="qd-who">
            <b>{name}</b>
            <span>
              {group === "waiting" || group === "here" || (group === "done" && !ATTENDED.includes(ticket.state))
                ? t("window", span(ticket))
                : seenBy
                  ? t(group === "with" ? "withDoctor" : "sawDoctor", { name: seenBy })
                  : t("window", span(ticket))}
            </span>
            <span>{[t(`channel.${ticket.channel ?? "ONLINE"}`), ticket.reference, fee].filter(Boolean).join(" · ")}</span>
          </span>
          <span className="qd-marks">
            {next && <span className="desk-standing desk-standing-booked">{t("mark.next")}</span>}
            {group === "here" && <span className="desk-standing desk-standing-confirmed">{t("mark.here")}</span>}
            {group === "done" && (
              <span className="desk-standing desk-standing-neutral">
                {t(`state.${saidState(ticket)}`, { defaultValue: t("state.COMPLETED") })}
              </span>
            )}
            {marksOf(ticket).map(({ key, tone }) => (
              <span key={key} className={`desk-standing desk-standing-${tone}`}>
                {key === "accepted" && ticket.invite?.eta ? t("mark.coming", { at: clock.time(ticket.invite.eta) }) : t(`mark.${key}`)}
              </span>
            ))}
          </span>
        </>,
      )}
      {onInvited && (
        <span className="qd-acts qd-asked" role="group" aria-label={t("act.invited", { name })}>
          <span>{t("act.askedEarlier")}</span>
          <RippleButton className="desk-answer qd-quiet" disabled={busy !== null} onClick={() => onInvited("YES")}>
            {t("act.coming")}
          </RippleButton>
          <RippleButton className="desk-answer qd-quiet" disabled={busy !== null} onClick={() => onInvited("NO")}>
            {t("act.notComing")}
          </RippleButton>
        </span>
      )}
      {(onArrive || onUrgent || onFinish || onAbsent || onLeft || undo) && (
        <span className="qd-acts">
          {onUrgent && (
            <RippleButton
              className="desk-answer qd-quiet"
              disabled={busy !== null}
              aria-label={t(ticket.urgent ? "act.clearNamed" : "act.urgentNamed", { name })}
              onClick={onUrgent}
            >
              {t(ticket.urgent ? "act.clear" : "act.urgent")}
            </RippleButton>
          )}
          {undo && (
            <RippleButton
              className="desk-answer qd-quiet"
              disabled={busy !== null}
              aria-label={t(`act.undo.${undo}`, { name })}
              onClick={() => onUndo(undo)}
            >
              {t("act.undo.go")}
            </RippleButton>
          )}
          {onLeft && (
            <RippleButton
              className="desk-answer qd-quiet"
              disabled={busy !== null}
              aria-label={t("act.leftNamed", { name })}
              onClick={onLeft}
            >
              {t("act.left")}
            </RippleButton>
          )}
          {onAbsent && (
            <RippleButton
              className="desk-answer qd-quiet"
              disabled={busy !== null}
              aria-label={t("act.absentNamed", { name })}
              onClick={onAbsent}
            >
              {t("act.absent")}
            </RippleButton>
          )}
          {onArrive && (
            <RippleButton className="desk-answer" disabled={busy !== null} aria-label={t("act.arrivedNamed", { name })} onClick={onArrive}>
              <Check size={18} />
              {t("act.arrived")}
            </RippleButton>
          )}
          {onFinish && (
            <RippleButton className="desk-answer" disabled={busy !== null} aria-label={t("act.finishNamed", { name })} onClick={onFinish}>
              <Check size={18} />
              {t("finish")}
            </RippleButton>
          )}
        </span>
      )}
    </li>
  );
}

const PARTS = ["seen", "with", "here", "waiting"] as const;

/** How far the session is, everyone in it one bar, and its pace beside the plan. */
function Progress({ queue, onDoctors }: { queue: LiveQueue; onDoctors?: () => void }) {
  const { t } = useTranslation("queue");
  const parts = progressOf(queue.appointments);
  return (
    <section className="qd-panel" aria-label={t("progress.label")}>
      <h2>{t("progress.seen", { seen: parts.seen, count: parts.total })}</h2>
      <span className="qd-bar" aria-hidden="true">
        {PARTS.filter((id) => parts[id] > 0).map((id) => (
          <span key={id} className={`qd-${id}`} style={{ flexGrow: parts[id] }} />
        ))}
      </span>
      <dl className="qd-key">
        {PARTS.map((id) => (
          <div key={id} className={`qd-${id}`}>
            <dt>{t(`progress.${id}`)}</dt>
            <dd>{parts[id]}</dd>
          </div>
        ))}
      </dl>
      <p>
        {queue.actualPerHour == null
          ? t("progress.early", { plan: perHour(queue.plannedPerHour) })
          : t("progress.pace", { pace: perHour(queue.actualPerHour), plan: perHour(queue.plannedPerHour) })}
      </p>
      {onDoctors && (
        <RippleButton className="people-pill people-wide" onClick={onDoctors}>
          {t("doctors.open", { count: queue.rosteredClinicianCount })}
        </RippleButton>
      )}
    </section>
  );
}

/** The three rules that decide who is called, as they stand for this session. */
function RulesNow({ queue, onChange }: { queue: LiveQueue; onChange: () => void }) {
  const { t } = useTranslation("queue");
  const { shown } = useRuleWords();
  return (
    <section className="qd-panel" aria-label={t("rules.today")}>
      <dl className="qd-rules">
        {(["holdMinutes", "lateGraceMinutes", "maxBypass"] as const).map((name) => (
          <div key={name}>
            <dt>{t(`rules.short.${name}`)}</dt>
            <dd>{queue.policy && shown(name, queue.policy[name])}</dd>
          </div>
        ))}
      </dl>
      <RippleButton className="people-pill people-wide" onClick={onChange}>
        {t("rules.today")}
      </RippleButton>
    </section>
  );
}

/** Whether a unit runs a queue: it offers a general consultation (the outpatient department). */
export function runsQueue(types: { serviceLine: string; clinicIds?: string[] | null }[], clinicId: string | null | undefined): boolean {
  return types.some((t) => t.serviceLine === "GENERAL" && offeredAt(t as never, clinicId));
}
