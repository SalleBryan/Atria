/**
 * The outpatient queue, for the desk, the doctors and the unit manager
 * (FR-BKG-10, FR-BKG-13, ADR 0022; redesigned 2026-12-24).
 *
 * One card is solid blue and says what to do next: call this patient, wait for
 * that one, invite someone, or finish with the patient in the room. What a call
 * costs is on it before the press. When there is nothing to do it is not there.
 * Everyone still to be called is a card each, in the order their places were
 * taken, online and walk-in together, with one button; what is done less often
 * is behind the three dots (2026-12-26). On a phone the session's own figures
 * and rules are a tab; on a wide screen they stay open.
 *
 * The menu under the title turns to another session of the day, or to the
 * fortnight's (QueueSessions.tsx). The forms are sheets (QueueSheets.tsx).
 */

import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";

import { api, type Me } from "../api/client";
import { startPolling } from "../api/network";
import { useSession } from "../auth/session";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Alert, Bell, Calendar, Check, Clock, Close, Phone, Search, SignOut, Undo, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { PageTop } from "../components/PageTop";
import { type PickerOption, SelectMenu } from "../components/Pickers";
import { staffFailure } from "../components/refusals";
import { type RowAction, RowActions } from "../components/RowActions";
import { rank } from "../components/SearchSuggest";
import { Tabs } from "../components/Tabs";
import { MATRIX } from "../generated/permissions";
import { useTier } from "../layout/fit";
import { clock, feeText, offeredAt } from "../patient/data";
import { doctor, fullName, noShowDue, patientName, roleOf, saidState, useStaffData } from "./data";
import { phoneShown } from "./Patients";
import { Broken } from "./people";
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

/** What the menu under the title holds beside the day's own sessions. */
const TODAY = "today";
const SESSIONS = "sessions";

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
  const publish = { text: t("publish.open"), run: () => setAsking({ kind: "publish" }) };
  const adds = !planning && !!session && session.status !== "CLOSED" && can(role, "queue.add_walk_in");

  const when = (
    <SelectMenu
      className="top-when"
      label={t("views")}
      width={260}
      value={planning ? SESSIONS : (session?.sessionId ?? TODAY)}
      options={[
        ...(todays.length
          ? todays.map((s) => ({
              id: s.sessionId,
              label: t(`when.${s.partOfDay}`),
              hint: t("sessions.hours", { from: s.startTime, to: s.endTime }),
            }))
          : [{ id: TODAY, label: t("when.today") }]),
        { id: SESSIONS, label: t("when.sessions") },
      ]}
      onChange={(id) =>
        go(id === SESSIONS ? { view: "sessions", show: null } : { view: null, session: id === TODAY ? null : id, show: null })
      }
    />
  );

  return (
    <div className="desk people qd">
      <PageTop
        title={t("title")}
        under={when}
        search={!planning && session ? { value: query, onChange: setQuery, label: t("search") } : undefined}
        add={
          planning
            ? publishes
              ? publish
              : undefined
            : adds
              ? { text: t("walkIn.open"), run: () => setAsking({ kind: "walk-in" }) }
              : undefined
        }
      />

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
}) {
  const { t } = useTranslation("queue");
  const { t: tv } = useTranslation("visitPage");
  const role = roleOf(me);
  const tier = useTier();
  const wide = tier === "desktop";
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

  const calls = can(role, "queue.assign_next");
  const calling = busy === `/sessions/${sessionId}/next`;
  // A doctor finishes with the patient in the room before the next is called, so that is the step shown.
  const strong = mine.length ? (
    <>
      {mine.map((ticket) => (
        <section key={ticket.appointmentId} className="care-next desk-next qd-now" aria-label={t("mine.label")}>
          <p className="qd-now-what">{t("now.at", { what: t("mine.label"), place: ticket.position })}</p>
          <h2>{named(ticket)}</h2>
          <div className="qd-now-acts">
            <RippleButton className="care-action care-action-main" disabled={busy !== null} onClick={() => finish(ticket)}>
              <Check size={19} />
              {t("finish")}
            </RippleButton>
            <Link className="care-action" to={`/console/visits/${ticket.appointmentId}?date=${session.sessionDate}`}>
              {t("openVisit")}
            </Link>
          </div>
        </section>
      ))}
      {(next.kind === "call" || next.kind === "absent" || next.kind === "held") && (
        <p className="qd-then">
          {next.kind === "held"
            ? t("now.then", { name: nameOf(next.appointmentId), place: next.position })
            : t("now.then", { name: named(next.ticket), place: next.ticket.position })}
        </p>
      )}
    </>
  ) : next.kind === "call" || next.kind === "absent" || next.kind === "held" ? (
    <Now next={next} queue={queue} now={now} nameOf={nameOf} brief={tier === "mobile"}>
      {next.kind === "absent"
        ? can(role, "queue.invite") &&
          session.status !== "CLOSED" &&
          queue.invites && (
            <Invite
              outlook={queue.invites}
              busy={busy !== null}
              onSend={(count) => void step(`/sessions/${sessionId}/invites`, t("said.invited", { count }), {})}
            />
          )
        : calls &&
          (next.kind === "call" || next.canCall) && (
            <Call
              strong={next.kind === "call"}
              text={next.kind === "held" ? t("call.anyway") : t(iAmDoctor ? "call.mine" : "call.short")}
              label={next.kind === "call" && !iAmDoctor ? t("call.next") : undefined}
              busy={busy !== null}
              calling={calling}
              onCall={() => (next.kind === "held" ? ask({ kind: "override" }) : next.breach ? ask({ kind: "confirm" }) : void call())}
              doctors={
                iAmDoctor
                  ? null
                  : doctors.map((d) => {
                      const seeing = places.with.find((a) => a.clinicianProfileId === d.clinicianProfileId);
                      return {
                        id: d.clinicianProfileId,
                        label: doctor(d),
                        hint: seeing ? t("doctor.with", { name: named(seeing) }) : t("doctor.free"),
                      };
                    })
              }
              chosen={chosen}
              onChoose={setDoctorId}
            />
          )}
    </Now>
  ) : null;
  // Looking for someone on a phone, the matches come first.
  const aside = wide || (strong && !(tier === "mobile" && words));
  const over = next.kind === "finished" && show === "line";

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
            {!words && (
              <Tabs
                label={t("filters")}
                value={show}
                onChange={onShow}
                options={SHOWS.filter((id) => !(wide && id === "session")).map((id) => ({
                  id,
                  label: t(`show.${id}`),
                  count: id === "session" ? undefined : places[id].length,
                }))}
              />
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
              <>
                <EmptyState
                  icon={show === "done" ? Check : Users}
                  title={t(over ? "now.finishedTitle" : `empty.${show}.title`)}
                  body={t(over ? (session.status === "CLOSED" ? "now.finishedClosed" : "now.finishedBody") : `empty.${show}.body`)}
                >
                  {over && session.status !== "CLOSED" && can(role, "queue.add_walk_in") && (
                    <button type="button" className="account-change" onClick={() => ask({ kind: "walk-in" })}>
                      {t("walkIn.open")}
                    </button>
                  )}
                </EmptyState>
                {/* A tablet has room for how the session went, where a phone has its tab. */}
                {over && tier === "tablet" && <div className="qd-panels">{panels}</div>}
              </>
            )}
          </section>

          {aside && (
            <aside className="desk-open" aria-label={t("now.label")}>
              {strong}
              {wide && panels}
            </aside>
          )}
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
  brief,
  children,
}: {
  next: Exclude<Next, { kind: "finished" | "nobody" }>;
  queue: LiveQueue;
  now: number;
  nameOf: (appointmentId: string) => string;
  /** On a phone, who a call goes ahead of is one sentence and the rest opens. */
  brief: boolean;
  /** What can be done about it. */
  children: ReactNode;
}) {
  const { t } = useTranslation("queue");
  const [why, setWhy] = useState(false);
  if (next.kind === "held") {
    const left = minutesLeft(next.until, now);
    const what = !next.running ? t("now.heldNext") : left > 0 ? t("now.held", { count: left }) : t("now.heldEnding");
    return (
      <section className="care-next desk-next qd-now" aria-label={t("now.label")}>
        <p className="qd-now-what">{what}</p>
        <h2>{nameOf(next.appointmentId)}</h2>
        <p>
          {t("now.heldFor", { place: next.position })} {t(next.running ? "now.phone" : "now.phoneSoon")}{" "}
          {!queue.heldPhone && t("now.noPhone")}
        </p>
        <div className="qd-now-acts">
          {queue.heldPhone && (
            <a className="care-action care-action-main qd-phone" href={`tel:${queue.heldPhone}`}>
              <Phone size={19} />
              {phoneShown(queue.heldPhone)}
            </a>
          )}
          {children}
        </div>
      </section>
    );
  }
  const { ticket } = next;
  const passes = next.kind === "call" ? next.passes : [];
  const breach = next.kind === "call" && next.breach;
  // A call that would run past someone's time says so without being asked.
  const full = !brief || why || breach;
  const first = passes[0];
  return (
    <section className="care-next desk-next qd-now" aria-label={t("now.label")}>
      <p className="qd-now-what">
        {t("now.at", {
          what: t(next.kind === "absent" ? "now.absent" : ticket.urgent ? "now.urgent" : "now.call"),
          place: ticket.position,
        })}
      </p>
      <h2>{nameOf(ticket.appointmentId)}</h2>
      {next.kind === "absent" ? (
        <p>{t("now.expected", span(ticket))}</p>
      ) : !first ? (
        <p>{t("now.hereNow")}</p>
      ) : full ? (
        <p>
          {t(passes.length > 1 ? "now.passesMany" : "now.passes", {
            names: passes
              .map((p) =>
                t(p.windowEnd ? "now.passed" : "now.passedPlain", {
                  name: nameOf(p.appointmentId),
                  place: p.position,
                  at: p.windowEnd ? clock.time(p.windowEnd) : "",
                }),
              )
              .join(", "),
          })}{" "}
          {breach && t("now.breach", { count: next.minutes ?? 0 })}
        </p>
      ) : (
        <p>
          {passes.length > 1
            ? t("now.aheadMany", { name: nameOf(first.appointmentId), count: passes.length - 1 })
            : t("now.ahead", { name: nameOf(first.appointmentId) })}{" "}
          <button type="button" className="qd-why" aria-expanded={false} onClick={() => setWhy(true)}>
            {t("now.why")}
          </button>
        </p>
      )}
      {next.kind === "call" ? <div className="qd-now-acts">{children}</div> : children}
    </section>
  );
}

/** Who is free, and the call. Pressed with nobody chosen, it points at the choice. */
function Call({
  strong,
  text,
  label,
  busy,
  calling,
  doctors,
  chosen,
  onChoose,
  onCall,
}: {
  /** The one thing to do, rather than the way round it. */
  strong: boolean;
  text: string;
  /** What a short button says in full. */
  label?: string;
  busy: boolean;
  calling: boolean;
  /** Nothing for a doctor, who calls for themselves. */
  doctors: PickerOption[] | null;
  chosen: string | null;
  onChoose: (id: string) => void;
  onCall: () => void;
}) {
  const { t } = useTranslation("queue");
  const box = useRef<HTMLDivElement>(null);
  const [missed, setMissed] = useState(false);
  const lacks = !!doctors && !chosen;
  function press() {
    if (!lacks) return onCall();
    setMissed(true);
    navigator.vibrate?.([30, 40, 30]);
    const choice = box.current;
    if (!choice) return;
    choice.classList.remove("input-nudge");
    void choice.offsetWidth; // restart the animation
    choice.classList.add("input-nudge");
    choice.querySelector("button")?.focus();
  }
  return (
    <>
      {doctors && (
        <div ref={box} className="qd-doctor-box">
          <SelectMenu
            className="qd-doctor"
            label={t("doctor.label")}
            placeholder={t(doctors.length ? "doctor.choose" : "doctor.none")}
            disabled={doctors.length === 0}
            value={chosen}
            width={300}
            options={doctors}
            onChange={onChoose}
          />
        </div>
      )}
      <RippleButton
        className={`care-action${strong ? " care-action-main" : ""}`}
        aria-label={label}
        disabled={busy || doctors?.length === 0}
        aria-busy={calling || undefined}
        onClick={press}
      >
        {strong && <Bell size={19} />}
        {text}
      </RippleButton>
      {missed && lacks && (
        <p className="qd-missed" role="alert">
          {t("doctor.first")}
        </p>
      )}
    </>
  );
}

/** Nobody is here: those expected can be asked to come sooner. Nobody loses a place by it. */
function Invite({ outlook, busy, onSend }: { outlook: NonNullable<LiveQueue["invites"]>; busy: boolean; onSend: (count: number) => void }) {
  const { t } = useTranslation("queue");
  const count = outlook.eligible.length;
  return (
    <>
      <p>
        {count > 0
          ? t("invite.can", { count, minutes: outlook.openMinutes })
          : outlook.open > 0
            ? t("invite.out", { count: outlook.open })
            : t("invite.cannot")}
      </p>
      {count > 0 && (
        <div className="qd-now-acts">
          <RippleButton className="care-action care-action-main" disabled={busy} onClick={() => onSend(count)}>
            <Bell size={19} />
            {t("invite.go")}
          </RippleButton>
        </div>
      )}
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
  const wide = useTier() === "desktop";
  const group = groupOf(ticket);
  const fee = group === "here" && ticket.fee ? (feeOf(ticket.fee) ?? t("fee.free")) : null;
  // One thing to say about when or with whom, then what stands out, each in the colour of its kind.
  const saw = seenBy && (group === "with" || ATTENDED.includes(ticket.state));
  const times = span(ticket);
  const about =
    group === "waiting" || group === "here"
      ? wide
        ? t("window", times)
        : t("until", { at: times.to })
      : saw
        ? t(group === "with" ? "withDoctor" : "sawDoctor", { name: seenBy })
        : group === "with"
          ? t("until", { at: times.to })
          : t(`state.${saidState(ticket)}`, { defaultValue: t("state.COMPLETED") });
  const says: { key: string; tone: string; text: string }[] = [
    ...(next ? [{ key: "next", tone: "booked", text: t("mark.next") }] : []),
    ...(group === "here" && !next ? [{ key: "here", tone: "confirmed", text: t("mark.here") }] : []),
    ...marksOf(ticket).map(({ key, tone }) => ({
      key,
      tone,
      text: key === "accepted" && ticket.invite?.eta ? t("mark.coming", { at: clock.time(ticket.invite.eta) }) : t(`mark.${key}`),
    })),
  ];
  const more: RowAction[] = [
    ...(onInvited
      ? [
          { key: "coming", label: t("act.coming"), icon: Check, pick: () => onInvited("YES") },
          { key: "notComing", label: t("act.notComing"), icon: Clock, pick: () => onInvited("NO") },
        ]
      : []),
    ...(onUrgent ? [{ key: "urgent", label: t(ticket.urgent ? "act.clear" : "act.urgent"), icon: Alert, pick: onUrgent }] : []),
    ...(onAbsent ? [{ key: "absent", label: t("act.absent"), icon: Close, pick: onAbsent }] : []),
    ...(undo ? [{ key: "undo", label: t(`act.undo.${undo}`), icon: Undo, pick: () => onUndo(undo) }] : []),
    ...(onLeft ? [{ key: "left", label: t("act.left"), icon: SignOut, pick: onLeft }] : []),
  ];
  const inside = (
    <>
      <span className="qd-place">
        <span className="visually-hidden">{t("place")} </span>
        {ticket.position}
      </span>
      <span className="qd-who">
        <b>{name}</b>
        <span>
          <span>{about}</span>
          {says.map(({ key, tone, text }) => (
            <Fragment key={key}>
              , <strong className={`qd-is-${tone}`}>{text}</strong>
            </Fragment>
          ))}
        </span>
      </span>
    </>
  );
  return (
    <li className={`desk-card qd-card${group === "done" ? " desk-card-done" : ""}`}>
      {onOpen ? (
        <RippleButton className="qd-open" onClick={onOpen}>
          {inside}
        </RippleButton>
      ) : (
        <div className="qd-open qd-still">{inside}</div>
      )}
      {fee && (
        <span className="qd-fee">
          <span className="visually-hidden">{t("fee.label")} </span>
          {fee}
        </span>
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
      {more.length > 0 && <RowActions label={t("act.more", { name })} title={name} actions={more} disabled={busy !== null} />}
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
