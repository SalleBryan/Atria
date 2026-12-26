/**
 * One visit (FR-VIS-02), and what can happen to it from here: arrival
 * (FR-STF-04), the consultation, a move (FR-VIS-07), a no-show once its grace
 * has passed (FR-STF-05), and a cancellation (FR-VIS-03).
 *
 * Only the actions the visit's state and the reader's role allow are offered,
 * so nothing is shown and then refused; an administrator reads and changes
 * nothing. The patient's answers are for the assigned clinician only.
 *
 * On a wide screen the visit and its facts have the room and what happened
 * stands beside them; on a phone details and activity are tabs.
 *
 * The visit is read by id; its patient's name comes from the day it sits on,
 * which is the list the reader's role can read anyway.
 */

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";

import { api, ApiError } from "../api/client";
import { useSession } from "../auth/session";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { FeeRecord } from "../components/FeeRecord";
import { ArrowLeft, Bell, Calendar, Check, CheckMark, Clock, Close, Lock } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { MoveVisit, toldText } from "../components/MoveVisit";
import { staffFailure } from "../components/refusals";
import { FeePayment } from "../components/SandboxPayment";
import { VisitHistory } from "../components/VisitHistory";
import { useTier } from "../layout/fit";
import { AnswerList } from "../patient/BeforeVisit";
import { unconfirmed } from "../patient/answers";
import { ACTIVE_STATES, type Appointment, type CareContext, clock, initials } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { CancelVisit } from "./CancelVisit";
import {
  can,
  CANCELLED_STATES,
  doctor,
  fullName,
  isDate,
  joinDirectory,
  minutesOf,
  noShowDue,
  type PatientName,
  patientName,
  readsOwnCalendar,
  roleOf,
  saidState,
  scheduleUrl,
  today,
  useReminderAt,
  useSchedule,
  useStaffData,
} from "./data";
import { staffState } from "./labels";
import { type Fix, PutRight, undoOf } from "./PutRight";
import { Snackbar } from "./Snackbar";

/** The states in which a visit still holds its time (the lifecycle's Scheduled). */
const SCHEDULED = ["BOOKED", "CONFIRMED", "RESCHEDULED", "DISRUPTED"];

type Read = { status: "loading" } | { status: "ready"; data: Appointment } | { status: "hidden" } | { status: "failed" };
type Tab = "details" | "activity";

export function VisitPage() {
  const { t, i18n } = useTranslation("visitPage");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { state: session } = useSession();
  const { state: directory } = useStaffData();
  const reminderAt = useReminderAt();
  const [visit, setVisit] = useState<Read>({ status: "loading" });
  const [fresh, setFresh] = useState(0);
  // A booking made at the desk lands here, saying what it did; the week says where to go back to.
  const [came] = useState(useLocation().state as { said?: string; from?: string } | null);
  const [said, setSaid] = useState<string | null>(came?.said ?? null);
  const [acting, setActing] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [fixing, setFixing] = useState<Fix | null>(null);
  const [tab, setTab] = useState<Tab>("details");
  const phone = useTier() === "mobile";

  useEffect(() => {
    let live = true;
    api<Appointment>(`/appointments/${id}`)
      .then((data) => live && setVisit({ status: "ready", data }))
      .catch((error: unknown) => {
        if (!live) return;
        const hidden = error instanceof ApiError && (error.status === 403 || error.status === 404);
        // What is on screen stays there when reading it again fails.
        setVisit((now) =>
          now.status === "ready" && now.data.appointmentId === id && !hidden ? now : { status: hidden ? "hidden" : "failed" },
        );
      });
    return () => {
      live = false;
    };
  }, [id, fresh]);

  const me = session.status === "signed-in" ? session.me : undefined;
  const role = me ? roleOf(me) : "RECEPTIONIST";
  const appointment = visit.status === "ready" ? visit.data : undefined;
  const date = isDate(params.get("date")) ? (params.get("date") as string) : appointment ? clock.isoDate(appointment.startAt) : undefined;
  const { state: day } = useSchedule(
    me && date ? scheduleUrl(role, me, appointment?.clinicId ?? me.clinicId ?? undefined, date) : undefined,
  );
  // The name once read is kept, so a move to another day does not blank the page.
  const known = useRef<{ id: string; name: PatientName } | null>(null);
  if (appointment && day.status === "ready") {
    const name = patientName(day.data.patients, appointment);
    if (name.givenName || name.familyName) known.current = { id: appointment.appointmentId, name };
  }

  const root = `desk unit vp${role === "TENANT_ADMIN" ? " hospital" : ""}`;
  const toWeek = came?.from?.startsWith("/console/week");
  const back = toWeek ? (came?.from as string) : `/console${date ? `?date=${date}` : ""}`;
  const backWords = t(toWeek ? "back.week" : "back.day");
  const head = (title: string, chip?: ReactNode) => (
    <header className="desk-bar vp-bar">
      <Link className="icon-button" to={back} aria-label={backWords}>
        <ArrowLeft size={20} />
      </Link>
      <h1>{title}</h1>
      {chip}
    </header>
  );

  if (visit.status === "hidden" || visit.status === "failed") {
    const hidden = visit.status === "hidden";
    return (
      <div className={root}>
        {head(t("visit"))}
        <EmptyState icon={hidden ? Lock : Calendar} title={t(hidden ? "hidden" : "broken")} body={t(hidden ? "hiddenBody" : "brokenBody")}>
          {hidden ? (
            <Link className="account-change" to={back}>
              {backWords}
            </Link>
          ) : (
            <button
              type="button"
              className="account-change"
              onClick={() => {
                setVisit({ status: "loading" });
                setFresh((n) => n + 1);
              }}
            >
              {t("tryAgain")}
            </button>
          )}
        </EmptyState>
      </div>
    );
  }
  const name = appointment && known.current?.id === appointment.appointmentId ? known.current.name : { givenName: null, familyName: null };
  if (!appointment || (day.status === "loading" && !name.givenName && !name.familyName)) {
    return (
      <div className={root} aria-busy="true">
        {head(t("visit"))}
        <LoadingPane label={t("loading")} />
      </div>
    );
  }

  const joined = joinDirectory(directory.status === "ready" ? directory.data : undefined, appointment);
  const { state } = appointment;
  // A procedure's time waits for its patient's yes, so it never reads as confirmed.
  const waits = unconfirmed(appointment, joined.type);
  const tone = waits ? "awaiting" : staffState(state).tone;
  const stateWords = (of: string) => (waits ? t("state.unconfirmed") : t(`state.${of}`, { defaultValue: of }));
  const cancelled = CANCELLED_STATES.includes(state);
  const ahead = Date.parse(appointment.startAt) > Date.now();
  const scheduled = SCHEDULED.includes(state);
  // Each action as the matrix allows it: an administrator reads every visit
  // but books, moves, cancels and checks in none (audit 2026-10-05).
  const canCancel = can(role, "appointment.cancel") && ACTIVE_STATES.includes(state) && (ahead || state === "DISRUPTED");
  // A place in the queue has no time of its own to move, and the API refuses it.
  const canMove = can(role, "appointment.reschedule") && scheduled && !appointment.sessionId && (ahead || state === "DISRUPTED");
  const consults = Boolean(me?.roles.some((r) => r === "CLINICIAN" || r === "CLINIC_MANAGER"));
  const over = noShowDue(appointment);
  const asks = can(role, "appointment.mark_no_show") && over;
  const canArrive = can(role, "appointment.check_in") && scheduled && !asks && clock.isoDate(appointment.startAt) === today();
  const own = readsOwnCalendar(role);
  const undo = undoOf(appointment, { checkIn: can(role, "appointment.check_in"), noShow: can(role, "appointment.mark_no_show") });
  // Once called, only whoever called them knows they did not come in.
  const canLeave =
    (state === "ARRIVED" && can(role, "appointment.check_in")) ||
    (state === "IN_CONSULTATION" && consults && (role === "CLINIC_MANAGER" || appointment.clinicianProfileId === me?.staffId));
  const patient = fullName(name, t("patient"));
  const inSentence = fullName(name, t("thePatient"));
  const clinician = joined.clinician ? doctor(joined.clinician) : appointment.clinicianProfileId ? t("clinician") : null;

  async function act(action: string, done: string) {
    setActing(action);
    setFailed(null);
    try {
      await api(`/appointments/${appointment?.appointmentId}/${action}`, { method: "POST" });
      setSaid(done);
      navigator.vibrate?.(12);
      setFresh((n) => n + 1);
    } catch (caught) {
      setFailed(staffFailure(t, caught, t("failed")));
      setFresh((n) => n + 1);
    } finally {
      setActing(null);
    }
  }
  const dialog = (which: "move" | "cancel" | null) =>
    setParams({ ...(date ? { date } : {}), ...(which ? { [which]: "1" } : {}) }, { replace: true });

  const step = canArrive
    ? "arrive"
    : // A place in the queue is called from the queue, which names the doctor and keeps the order.
      state === "ARRIVED" && consults && !appointment.sessionId
      ? "start"
      : state === "IN_CONSULTATION" && consults
        ? "complete"
        : null;
  const main = (action: string, words: string, done: string) => (
    <RippleButton
      className="care-action care-action-main"
      disabled={acting !== null}
      aria-busy={acting === action || undefined}
      onClick={() => void act(action, done)}
    >
      <Check size={19} />
      <b>{words}</b>
    </RippleButton>
  );
  const actions = (step || asks || canMove || canCancel || undo || canLeave) && (
    <div className="care-actions">
      {step && main(step, t(`act.${step}`), t(`said.${step}`, { name: patient }))}
      {asks && (
        <>
          {main("arrive", t("act.came"), t("said.arrive", { name: patient }))}
          <RippleButton
            className="care-action"
            disabled={acting !== null}
            aria-busy={acting === "no-show" || undefined}
            onClick={() => void act("no-show", t("said.missed", { name: patient }))}
          >
            <b>{t("act.missed")}</b>
          </RippleButton>
        </>
      )}
      {canMove && (
        <RippleButton className="care-action" onClick={() => dialog("move")}>
          <b>{t("act.move")}</b>
        </RippleButton>
      )}
      {canCancel && (
        <RippleButton className="care-action" onClick={() => dialog("cancel")}>
          <b>{t("act.cancel")}</b>
        </RippleButton>
      )}
      {canLeave && (
        <RippleButton className="care-action" disabled={acting !== null} onClick={() => setFixing("left")}>
          <b>{t("putRight.left.open")}</b>
        </RippleButton>
      )}
      {undo && (
        <RippleButton className="care-action" disabled={acting !== null} onClick={() => setFixing(undo)}>
          <b>{t(`putRight.${undo}.open`)}</b>
        </RippleButton>
      )}
    </div>
  );

  const at = (instant: string | Date) => `${dayShort(instant, lng)}, ${clock.time(instant)}`;
  const whichDay = dayShort(appointment.startAt, lng);
  const reminder = reminderAt(appointment);
  const statement = (
    <section className="care-next desk-next vp-now" aria-label={t("visit")}>
      <p className="care-eyebrow">
        {(clock.isoDate(appointment.startAt) === today() ? t("today", { day: whichDay }) : whichDay).toUpperCase()}
      </p>
      <h2>{patient}</h2>
      <p className="care-who">
        {t("when", { from: clock.time(appointment.startAt), to: clock.time(appointment.endAt), count: minutesOf(appointment) })}
      </p>
      <p className="care-where">
        {[appointment.sessionId ? t("place", { place: appointment.position ?? "" }) : null, clinician, joined.type?.name]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {over && (
        <p className="care-reminder">
          <Clock size={16} />
          {t("unrecorded")} {asks && t("ask", { name: inSentence })}
        </p>
      )}
      {actions}
    </section>
  );

  const details = (
    <>
      <dl className="desk-facts vp-facts">
        <Fact label={t("facts.unit")}>{joined.clinic?.name ?? t("facts.unnamed")}</Fact>
        {joined.type && <Fact label={t("facts.type")}>{joined.type.name}</Fact>}
        <Fact label={t("facts.booked")}>{at(appointment.createdAt)}</Fact>
        <Fact label={t("facts.by")}>{t(`by.${appointment.bookedByRole ?? "PATIENT"}`, { defaultValue: t("facts.unknown") })}</Fact>
        <Fact label={t("facts.how")}>
          {appointment.channel ? t(`channel.${appointment.channel}`, { defaultValue: appointment.channel }) : t("facts.unknown")}
        </Fact>
        {scheduled && !over && (
          <Fact label={t("facts.reminder")}>
            {!reminder ? t("reminder.none") : t(reminder.getTime() > Date.now() ? "reminder.at" : "reminder.wasDue", { at: at(reminder) })}
          </Fact>
        )}
        <FeeRecord appointmentId={appointment.appointmentId} state={state} />
        <FeePayment appointmentId={appointment.appointmentId} state={state} />
        {appointment.patientPhone && (
          <Fact label={t("facts.phone")}>
            <a className="link" href={`tel:${appointment.patientPhone}`}>
              {appointment.patientPhone}
            </a>
          </Fact>
        )}
        {appointment.callbackPhone && appointment.callbackPhone !== appointment.patientPhone && (
          <Fact label={t("facts.callback")}>
            <a className="link" href={`tel:${appointment.callbackPhone}`}>
              {appointment.callbackPhone}
            </a>
          </Fact>
        )}
        {appointment.referral && (
          <Fact label={t("facts.referred")}>
            {[appointment.referral.referringClinicianName, appointment.referral.referringFacility].filter(Boolean).join(", ")}
          </Fact>
        )}
        {appointment.referral?.referralNote && <Fact label={t("facts.referralNote")}>{appointment.referral.referralNote}</Fact>}
      </dl>
      {clinician && (
        <div className="vp-person">
          <span className="unit-face" aria-hidden="true">
            {initials(joined.clinician?.givenName, joined.clinician?.familyName) || "?"}
          </span>
          <span className="unit-doctor-name">
            <b>{clinician}</b>
            <span>{[joined.clinician?.specialty, joined.clinic?.name].filter(Boolean).join(" · ")}</span>
          </span>
          <Link
            className="account-change"
            to={`/console/week?date=${clock.isoDate(appointment.startAt)}${own ? "" : `&clinician=${appointment.clinicianProfileId}`}${
              role === "TENANT_ADMIN" ? `&clinic=${appointment.clinicId}` : ""
            }`}
          >
            {t(own ? "person.yours" : "person.week")}
          </Link>
        </div>
      )}
      {joined.type?.intakeFormId && (
        <section className="vp-answers" aria-labelledby="visit-answers">
          <h2 id="visit-answers">{t("answers.title")}</h2>
          {own ? (
            <PatientAnswers appointmentId={appointment.appointmentId} />
          ) : (
            <p className="before-private">
              <Lock size={14} />
              {t("answers.private")}
            </p>
          )}
        </section>
      )}
    </>
  );

  const activity = (
    <VisitHistory
      appointmentId={appointment.appointmentId}
      audience="staff"
      className="vp-steps"
      refresh={`${state}-${appointment.startAt}-${appointment.version}`}
      fallback={
        <>
          <Step tone="dot-done" icon={<CheckMark size={11} />} title={t("history.BOOKED")}>
            {at(appointment.createdAt)}
          </Step>
          {cancelled && (
            <Step tone="dot-red" icon={<Close size={11} />} title={stateWords(saidState(appointment))}>
              {t("history.freed")}
            </Step>
          )}
        </>
      }
    >
      {!cancelled && (
        <Step
          tone="dot-amber-tint"
          icon={reminder ? <Clock size={11} /> : <Bell size={11} />}
          title={t(reminder ? "reminder.title" : "reminder.confirmed")}
        >
          {!reminder ? t("reminder.none") : t(reminder.getTime() > Date.now() ? "reminder.at" : "reminder.due", { at: at(reminder) })}
        </Step>
      )}
    </VisitHistory>
  );

  return (
    <div className={root}>
      {head(
        t("title", { reference: appointment.reference }),
        <span className={`desk-standing desk-standing-${tone}`} role="status">
          {stateWords(saidState(appointment))}
        </span>,
      )}
      {failed && <Notice tone="error">{failed}</Notice>}
      <div className="vp-cols">
        <div className="vp-main">
          {statement}
          {phone && (
            <div className="desk-tabs" role="group" aria-label={t("tabs")}>
              {(["details", "activity"] as const).map((which) => (
                <RippleButton
                  key={which}
                  className={`desk-tab${tab === which ? " desk-tab-on" : ""}`}
                  aria-pressed={tab === which}
                  onClick={() => setTab(which)}
                >
                  {t(which)}
                </RippleButton>
              ))}
            </div>
          )}
          {phone ? (tab === "details" ? details : activity) : details}
        </div>
        {!phone && (
          <section className="vp-side" aria-labelledby="visit-activity">
            <h2 id="visit-activity">{t("activity")}</h2>
            {activity}
          </section>
        )}
      </div>

      {params.get("move") === "1" && canMove && (
        <MoveVisit
          appointment={appointment}
          type={joined.type}
          who={{ label: patient }}
          withWhom={doctor(joined.clinician, "")}
          byStaff
          onClose={() => dialog(null)}
          onMoved={(moved) => {
            setParams({ date: clock.isoDate(moved.startAt) }, { replace: true });
            setSaid(
              t("said.moved", {
                reference: moved.reference,
                day: dayShort(moved.startAt, lng),
                time: clock.time(moved.startAt),
                told: toldText(t, appointment, "CLINIC", patient),
              }),
            );
            setFresh((n) => n + 1);
          }}
        />
      )}
      {params.get("cancel") === "1" && canCancel && (
        <CancelVisit
          appointment={appointment}
          patient={name}
          clinician={joined.clinician}
          type={joined.type}
          onClose={() => dialog(null)}
          onCancelled={(message) => {
            dialog(null);
            setSaid(message);
            setFresh((n) => n + 1);
          }}
        />
      )}
      {fixing && (
        <PutRight
          fix={fixing}
          visit={appointment}
          name={patient}
          onClose={() => setFixing(null)}
          onDone={(message) => {
            setSaid(message);
            setFresh((n) => n + 1);
          }}
        />
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

const Step = ({ tone, icon, title, children }: { tone: string; icon: ReactNode; title: string; children: ReactNode }) => (
  <li>
    <span className={`timeline-dot ${tone}`} aria-hidden="true">
      {icon}
    </span>
    <span>
      <span className="timeline-title">{title}</span>
      <span className="timeline-sub">{children}</span>
    </span>
  </li>
);

/** The patient's intake answers, for the assigned clinician only (FR-PRV-10). */
export function PatientAnswers({ appointmentId }: { appointmentId: string }) {
  const { t } = useTranslation("visitPage");
  const [care, setCare] = useState<CareContext | null | "failed">(null);
  useEffect(() => {
    let live = true;
    api<CareContext>(`/appointments/${appointmentId}/care-context`)
      .then((found) => live && setCare(found))
      .catch(() => live && setCare("failed"));
    return () => {
      live = false;
    };
  }, [appointmentId]);
  if (care === null) return <LoadingPane label={t("answers.loading")} />;
  if (care === "failed") return <p className="empty">{t("answers.broken")}</p>;
  if (!care.form || !care.answers) return <p className="empty">{t("answers.none")}</p>;
  return (
    <>
      <AnswerList form={care.form} answers={care.answers} />
      <p className="before-private">
        <Lock size={13} />
        {t("answers.yours")}
      </p>
    </>
  );
}
