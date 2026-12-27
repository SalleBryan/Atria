/**
 * One visit (FR-VIS-02), and what can happen to it from here: arrival
 * (FR-STF-04), the consultation, a move (FR-VIS-07), a no-show once its grace
 * has passed (FR-STF-05), and a cancellation (FR-VIS-03).
 *
 * The patient is the page's name and the line under it says how the visit
 * stands. One strong card holds what is due now, and only that: whether they
 * came, a new time, their arrival, the consultation, or a fee still to pay
 * once they are here. With nothing due there is no such card. What puts a
 * record right (ADR 0033) is rare, so it stands last, under its own heading.
 *
 * Only the actions the visit's state and the reader's role allow are offered,
 * so nothing is shown and then refused; an administrator reads and changes
 * nothing. The patient's answers are for the assigned clinician only.
 *
 * On a wide screen what happened stands beside the visit; on a phone details
 * and activity are tabs.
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
import { Bell, Calendar, Check, CheckMark, Clock, Close, Lock, Undo } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { MoveVisit, toldText } from "../components/MoveVisit";
import { PageTop } from "../components/PageTop";
import { staffFailure } from "../components/refusals";
import { type DeskFee, FeePayment, useDeskFee } from "../components/SandboxPayment";
import { Tabs } from "../components/Tabs";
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
import { OpenRow } from "./dayParts";
import { minutesLate } from "./deskView";
import { staffState } from "./labels";
import { phoneShown } from "./Patients";
import { CashSheet, type Fix, PutRight, undoOf } from "./PutRight";
import { Snackbar } from "./Snackbar";

/** The states in which a visit still holds its time (the lifecycle's Scheduled). */
const SCHEDULED = ["BOOKED", "CONFIRMED", "RESCHEDULED", "DISRUPTED"];

/** The patient is in the hospital, so a fee still owed can be asked for. */
const HERE = ["ARRIVED", "IN_CONSULTATION"];
/** How each standing is coloured, always with its word. */
const SAID: Record<string, string> = { confirmed: "said-good", awaiting: "said-wait", cancelled: "said-bad" };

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
  const [cash, setCash] = useState<"take" | "undo" | null>(null);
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
  const { read: feeRead, fee } = useDeskFee(id, appointment?.state);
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
  const head = (title: string, line: ReactNode = "") => (
    <PageTop back={{ to: back, text: backWords }} title={title} wide under={<p className="top-line vp-line">{line}</p>} />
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
  // Whoever is at the desk takes the fee; for them the page waits to know whether one is owed.
  const collects = can(role, "payment.resolve") && can(role, "appointment.check_in");
  const feeAsked = collects && !!appointment && HERE.includes(appointment.state);
  if (!appointment || (day.status === "loading" && !name.givenName && !name.familyName) || (feeAsked && !feeRead)) {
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
  const button = (action: string, words: string, done: string, main = true) => (
    <RippleButton
      key={action}
      className={`care-action${main ? " care-action-main" : ""}`}
      disabled={acting !== null}
      aria-busy={acting === action || undefined}
      onClick={() => void act(action, done)}
    >
      {main && <Check size={19} />}
      <b>{words}</b>
    </RippleButton>
  );
  const at = (instant: string | Date) => `${dayShort(instant, lng)}, ${clock.time(instant)}`;
  const onDay = clock.isoDate(appointment.startAt) === today() ? t("line.today") : dayShort(appointment.startAt, lng);
  const span = { day: onDay, from: clock.time(appointment.startAt), to: clock.time(appointment.endAt) };
  const reminder = reminderAt(appointment);
  const owes = fee && !fee.paid ? fee : null;
  // Only the receptionist takes cash, and takes back what they recorded by mistake, the same day (ADR 0036).
  const takesCash = can(role, "payment.take_cash");
  const undoesCash = takesCash && !!fee?.cash?.at && clock.isoDate(fee.cash.at) === today();
  const newTime = canMove && state === "DISRUPTED";
  const late = minutesLate(appointment);

  // The one thing to do next, or nothing.
  const due = asks ? (
    <Due what={t("unrecorded")} title={t("due.came")}>
      {button("arrive", t("act.came"), t("said.arrive", { name: patient }))}
      {button("no-show", t("act.missed"), t("said.missed", { name: patient }), false)}
    </Due>
  ) : newTime ? (
    <Due what={t("due.taken")} title={t("due.newTime")}>
      <RippleButton className="care-action care-action-main" onClick={() => dialog("move")}>
        <b>{t("act.move")}</b>
      </RippleButton>
      {canArrive && button("arrive", t("act.arrive"), t("said.arrive", { name: patient }), false)}
    </Due>
  ) : step ? (
    <Due
      what={t(`due.${step}.what`)}
      title={
        step !== "arrive"
          ? t(`due.${step}.title`)
          : late > 0
            ? t("due.late", { count: late })
            : t("due.at", { time: clock.time(appointment.startAt) })
      }
      more={step === "arrive" && collects && owes ? t("due.payToo", { amount: owes.amount }) : undefined}
    >
      {button(step, t(`act.${step}`), t(`said.${step}`, { name: patient }))}
    </Due>
  ) : feeAsked && owes ? (
    <FeeDue fee={owes} onCash={takesCash ? () => setCash("take") : undefined} onPaid={(amount) => setSaid(t("fee.paid", { amount }))} />
  ) : null;

  // The visit's own choices, where the next step is not already one of them.
  const choices = ((canMove && !newTime) || canCancel) && (
    <div className="vp-choices">
      {canMove && !newTime && (
        <RippleButton className="do vp-choice" onClick={() => dialog("move")}>
          {t("act.move")}
        </RippleButton>
      )}
      {canCancel && (
        <RippleButton className="do vp-choice vp-choice-ends" onClick={() => dialog("cancel")}>
          {t("act.cancel")}
        </RippleButton>
      )}
    </div>
  );
  const phones = [
    { key: "phone", number: appointment.patientPhone },
    { key: "callback", number: appointment.callbackPhone === appointment.patientPhone ? null : appointment.callbackPhone },
  ].flatMap(({ key, number }) => (number ? [{ key, number }] : []));
  const reach = phones.map(({ key, number }) => (
    <div className="vp-reach" key={key}>
      <p>
        <span>{t(`facts.${key}`)}</span>
        <b>{phoneShown(number)}</b>
      </p>
      <a className="do" href={`tel:${number}`} aria-label={t("call.label", { number })}>
        {t("call.do")}
      </a>
    </div>
  ));
  const corrections = (undo || canLeave || undoesCash) && (
    <section className="vp-right" aria-labelledby="visit-right">
      <h2 id="visit-right">{t("putRight.title")}</h2>
      <div className="vp-choices">
        {undo && (
          <RippleButton className="do vp-choice" disabled={acting !== null} onClick={() => setFixing(undo)}>
            <Undo size={18} />
            {t(`putRight.${undo}.open`)}
          </RippleButton>
        )}
        {undoesCash && (
          <RippleButton className="do vp-choice" disabled={acting !== null} onClick={() => setCash("undo")}>
            <Undo size={18} />
            {t("cash.undo.open")}
          </RippleButton>
        )}
        {canLeave && (
          <RippleButton className="do vp-choice" disabled={acting !== null} onClick={() => setFixing("left")}>
            {t("putRight.left.open")}
          </RippleButton>
        )}
      </div>
    </section>
  );

  const by = t(`by.${appointment.bookedByRole ?? "PATIENT"}`, { defaultValue: t("facts.unknown") });
  const via = appointment.channel && t(`via.${appointment.channel}`, { defaultValue: "" });
  const answers = joined.type?.intakeFormId && own && (
    <section className="vp-answers" aria-labelledby="visit-answers">
      <h2 id="visit-answers">{t("answers.title")}</h2>
      <PatientAnswers appointmentId={appointment.appointmentId} />
    </section>
  );
  const details = (
    <>
      {/* What the patient wrote is what their clinician came to read. */}
      {answers}
      <dl className="vp-facts">
        <Fact label={t("visit")}>
          {joined.type
            ? t("facts.length", { type: joined.type.name, count: minutesOf(appointment) })
            : t("facts.minutes", { count: minutesOf(appointment) })}
        </Fact>
        {fee && !(feeAsked && owes && !asks && !step) && <FeePayment fee={fee} onCash={takesCash ? () => setCash("take") : undefined} />}
        <FeeRecord appointmentId={appointment.appointmentId} state={state} />
        <Fact label={t("facts.unit")}>{joined.clinic?.name ?? t("facts.unnamed")}</Fact>
        <Fact label={t("facts.booked")}>{at(appointment.createdAt)}</Fact>
        <Fact label={t("facts.by")}>{via ? `${by}, ${via}` : by}</Fact>
        {scheduled && !over && (
          <Fact label={t("facts.reminder")}>
            {!reminder ? t("reminder.none") : t(reminder.getTime() > Date.now() ? "reminder.at" : "reminder.wasDue", { at: at(reminder) })}
          </Fact>
        )}
        {appointment.referral && (
          <Fact label={t("facts.referred")}>
            {[appointment.referral.referringClinicianName, appointment.referral.referringFacility].filter(Boolean).join(", ")}
          </Fact>
        )}
        {appointment.referral?.referralNote && <Fact label={t("facts.referralNote")}>{appointment.referral.referralNote}</Fact>}
        <Fact label={t("facts.reference")}>{appointment.reference}</Fact>
      </dl>
      {clinician && (
        <ul className="open-rows">
          <OpenRow
            mark={initials(joined.clinician?.givenName, joined.clinician?.familyName) || "?"}
            plain
            title={clinician}
            body={joined.clinician?.specialty ?? t("clinician")}
            end={t(own ? "person.yours" : "person.week")}
            to={`/console/week?date=${clock.isoDate(appointment.startAt)}${own ? "" : `&clinician=${appointment.clinicianProfileId}`}${
              role === "TENANT_ADMIN" ? `&clinic=${appointment.clinicId}` : ""
            }`}
          />
        </ul>
      )}
      {joined.type?.intakeFormId && !own && (
        <p className="before-private">
          <Lock size={14} />
          {t("answers.private")}
        </p>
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
        patient,
        <>
          <strong className={SAID[tone]} role="status">
            {stateWords(saidState(appointment))}
          </strong>{" "}
          {appointment.sessionId && appointment.position ? t("line.queue", { ...span, place: appointment.position }) : t("line.time", span)}
        </>,
      )}
      {failed && <Notice tone="error">{failed}</Notice>}
      <div className="vp-cols">
        <div className="vp-main">
          {due}
          {(phones.length > 0 || choices) && (
            <div className="vp-acts">
              {reach}
              {choices}
            </div>
          )}
          {phone && (
            <Tabs
              label={t("tabs")}
              options={(["details", "activity"] as const).map((which) => ({ id: which, label: t(which) }))}
              value={tab}
              onChange={setTab}
            />
          )}
          {phone && tab === "activity" ? activity : details}
          {corrections}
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
      {cash && fee && <CashSheet what={cash} fee={fee} name={patient} onClose={() => setCash(null)} onDone={setSaid} />}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}

/** The strong card: what is due now, and the buttons that settle it. */
const Due = ({ what, title, more, children }: { what: string; title: string; more?: string; children: ReactNode }) => {
  const { t } = useTranslation("visitPage");
  return (
    <section className="care-next desk-next now" aria-label={t("due.label")}>
      <p className="now-what">{what}</p>
      <h2>{title}</h2>
      {more && <p>{more}</p>}
      <div className="now-acts">{children}</div>
    </section>
  );
};

/**
 * A fee still owed by somebody who is here. Whoever takes cash records it as
 * the main step, unless a prompt still waits on a phone: then that is asked
 * about first. A check that finds nothing new says so, and when.
 */
function FeeDue({ fee, onCash, onPaid }: { fee: DeskFee; onCash?: () => void; onPaid: (amount: string) => void }) {
  const { t } = useTranslation("visitPage");
  const [checked, setChecked] = useState<string | null>(null);
  async function check() {
    setChecked(null);
    const found = await fee.check();
    if (found?.paid) onPaid(fee.amount);
    else if (found) setChecked(clock.time(new Date()));
  }
  const byCash = fee.open ? undefined : onCash;
  const still = t(fee.open ? "due.notApproved" : "due.notPaid");
  return (
    <section className="care-next desk-next now" aria-label={t("due.label")}>
      <p className="now-what">{t("due.pay")}</p>
      <h2>{fee.amount}</h2>
      <p role={fee.failure ? "alert" : "status"}>{fee.failure ?? (checked ? `${still} ${t("due.checked", { time: checked })}` : still)}</p>
      <div className="now-acts">
        {byCash && (
          <RippleButton className="care-action care-action-main" disabled={fee.busy} onClick={byCash}>
            <Check size={19} />
            <b>{t("cash.do")}</b>
          </RippleButton>
        )}
        <RippleButton
          className={`care-action${byCash ? "" : " care-action-main"}`}
          disabled={fee.busy}
          aria-busy={fee.busy || undefined}
          onClick={() => void check()}
        >
          <b>{t(fee.busy ? "fee.checking" : "due.check")}</b>
        </RippleButton>
      </div>
    </section>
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
