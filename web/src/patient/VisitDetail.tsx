/**
 * One visit (FR-VIS-01): what it is and what it asks as a statement, what can
 * be done about it, then a card each for the questions before it, its fee, its
 * details and what has happened to it.
 *
 * A visit that waits for the patient's answer (answers.ts) asks it in the
 * statement itself, so the answer is the first thing on the page.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiError } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { FeeRecord } from "../components/FeeRecord";
import { Alert, Bell, CheckMark, Close, Mail, Phone } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { failureText } from "../components/refusals";
import { PayFee } from "../components/SandboxPayment";
import { VisitHistory } from "../components/VisitHistory";
import { askOf, choosesOwnTime } from "./answers";
import { BeforeVisit } from "./BeforeVisit";
import { ACTIVE_STATES, type Appointment, clock, initials, join, reminderAt, useContact, usePatientData, whereInside } from "./data";
import { NewTimeOffer } from "./NewTimeOffer";
import { RequestDetail, TicketDetail } from "./QueueVisit";
import { VisitFeedback } from "./VisitFeedback";
import { VisitKeys, VisitStatement } from "./VisitStatement";
import { isRequest, useVisitWords } from "./visitWords";

/** Who booked a visit for the patient, and how: a specialist books their own follow-ups. */
function bookedKey({ channel, bookedByRole }: Pick<Appointment, "channel" | "bookedByRole">): string {
  if (channel === "PHONE" || channel === "WALK_IN" || channel === "REFERRAL")
    return `by.${bookedByRole === "CLINICIAN" ? "CLINICIAN" : "DESK"}.${channel}`;
  return channel === "APP" ? "by.app" : "by.online";
}

export function VisitDetail({
  appointment,
  onCancel,
  onMove,
  onMoved,
  onConfirmed,
}: {
  appointment: Appointment;
  onCancel: () => void;
  onMove: () => void;
  onMoved: (moved: Appointment) => Promise<void>;
  onConfirmed: () => Promise<void>;
}) {
  const { t } = useTranslation("visits");
  const { t: tv } = useTranslation("visitPage");
  const { t: th } = useTranslation("home");
  const { state, reload } = usePatientData();
  const contact = useContact();
  const words = useVisitWords();
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  if (state.status !== "ready") return null;
  const joined = join(state.data, appointment);
  const { clinician, clinic, type } = joined;
  const id = appointment.appointmentId;
  const status = words.standing(appointment, state.data);
  const ask = askOf(appointment, type);
  // Staff size a procedure when they place it, so its own length comes before the type's.
  const held = (Date.parse(appointment.endAt) - Date.parse(appointment.startAt)) / 60000;
  const minutes = held > 0 ? held : (type?.durationUnits ?? 0) * state.data.gridUnitMinutes;
  const active = ACTIVE_STATES.includes(appointment.state) && Date.parse(appointment.startAt) > Date.now();
  // Cancelled or without a time: nothing on the page may read as a time to come at.
  const cancelled = appointment.state.endsWith("CANCELLED");
  const off = cancelled || appointment.state === "DISRUPTED";
  const here = ["ARRIVED", "IN_CONSULTATION"].includes(appointment.state);
  const lead = state.data.reminderLeadHours;
  const reminder = reminderAt(appointment, lead);
  // A visit the hospital disrupted can be called off for as long as it stays open.
  const canCancel = active || appointment.state === "DISRUPTED";
  const going = !off && (here || ACTIVE_STATES.includes(appointment.state));
  const unit = clinic?.name ?? t("facts.unit");
  const payment = <PayFee appointmentId={id} service={type?.name} asks={going} />;

  if (appointment.sessionId) return <TicketDetail appointment={appointment} payment={payment} onCancel={onCancel} />;
  if (isRequest(appointment)) return <RequestDetail appointment={appointment} />;

  async function confirm() {
    setConfirming(true);
    setFailed(null);
    try {
      await api(`/appointments/${id}/confirm`, { method: "POST" });
      await onConfirmed();
    } catch (caught) {
      setFailed(failureText(tv, caught, tv("failed"), "patient"));
      setConfirming(false);
      // Refused, not lost on the way: the visit is no longer what is shown.
      if (caught instanceof ApiError && caught.status === 409) void reload();
    }
  }

  const confirmButton = (label: string) => (
    <div className="visit-answer">
      <RippleButton className="visit-yes" disabled={confirming} aria-busy={confirming || undefined} onClick={confirm}>
        {confirming ? <LoadingIndicator size={20} label={t("do.confirming")} /> : <CheckMark size={18} />}
        {confirming ? t("do.confirming") : label}
      </RippleButton>
    </div>
  );
  const time = clock.time(appointment.startAt);
  const day = words.near(appointment.startAt);
  const lostTime = th("newTime.body", { doctor: words.doctor(clinician), day: words.day(appointment.startAt), time });
  const what = [type?.name, minutes > 0 ? t("minutes", { count: minutes }) : null].filter(Boolean).join(", ");
  const place = [clinician?.specialty, clinic?.name].filter(Boolean).join(" · ");
  const told = contact.phone && contact.email ? "both" : contact.phone ? "text" : contact.email ? "email" : null;

  const statement =
    ask === "new-time" ? (
      <VisitStatement standing="ask" tag={status.label} title={th("newTime.choose")} where={lostTime}>
        <NewTimeOffer appointment={appointment} onMoved={onMoved} onMore={onMove} />
      </VisitStatement>
    ) : ask === "call-unit" ? (
      <VisitStatement standing="ask" tag={status.label} title={t("call.title")} where={`${lostTime} ${t("call.body", { unit })}`}>
        {clinic?.phone && (
          <div className="visit-answer">
            <a className="visit-yes" href={`tel:${clinic.phone.replace(/\s/g, "")}`}>
              <Phone size={18} />
              {t("call.do", { phone: clinic.phone })}
            </a>
          </div>
        )}
      </VisitStatement>
    ) : ask === "confirm-time" ? (
      <VisitStatement
        standing="ask"
        tag={status.label}
        title={words.at(appointment.startAt)}
        who={words.doctor(clinician)}
        where={[t("confirm.body", { unit }), clinic?.phone && t("confirm.phone", { phone: clinic.phone })].filter(Boolean).join(" ")}
      >
        {failed && <Notice tone="error">{failed}</Notice>}
        {confirmButton(t("do.confirm"))}
      </VisitStatement>
    ) : (
      <VisitStatement
        standing={going && (active || here) ? "on" : "off"}
        tag={status.label}
        title={off ? t("was", { day: words.day(appointment.startAt), time }) : th("hero.when", { day, time })}
        who={words.doctor(clinician)}
        where={place}
        face={initials(clinician?.givenName, clinician?.familyName) || "DR"}
      >
        {cancelled && <p className="care-reminder">{t("off")}</p>}
        {active && appointment.state === "CONFIRMED" && (
          <p className="care-reminder">
            <CheckMark size={15} />
            {t("sure")}
          </p>
        )}
        {active && told && reminder && reminder > new Date() && (
          <p className="care-reminder">
            <Bell size={15} />
            {t(`remind.${told}`, { day: words.day(reminder), time: clock.time(reminder) })}
          </p>
        )}
        {failed && <Notice tone="error">{failed}</Notice>}
        {active && appointment.state === "BOOKED" && confirmButton(t("do.there"))}
      </VisitStatement>
    );

  return (
    <>
      {statement}
      <VisitKeys
        appointment={appointment}
        joined={joined}
        going={active && !off}
        onMove={active && !ask && choosesOwnTime(type) ? onMove : undefined}
        onCancel={canCancel && !ask ? onCancel : undefined}
      />

      <div className="visit-cards">
        <div className="visit-stack">
          {appointment.state === "COMPLETED" && <VisitFeedback appointmentId={id} doctor={words.doctor(clinician)} />}
          {/* Keyed on the state and time: a cancel or a move re-reads whether the
              answers can still be changed. */}
          {type?.intakeFormId && (
            <BeforeVisit key={`${id}-${appointment.state}-${appointment.startAt}`} appointmentId={id} clinician={words.doctor(clinician)} />
          )}
          {payment}
        </div>

        <div className="visit-stack">
          <section className="visit-card" aria-labelledby="facts-title">
            <h3 id="facts-title">{t("facts.title")}</h3>
            <dl className="visit-facts">
              <div>
                <dt>{t("facts.reference")}</dt>
                <dd>{appointment.reference}</dd>
              </div>
              {what && (
                <div>
                  <dt>{t("facts.type")}</dt>
                  <dd>{what}</dd>
                </div>
              )}
              <div>
                <dt>{t("facts.unit")}</dt>
                <dd>{clinic?.name ?? t("facts.unlisted")}</dd>
              </div>
              <div>
                <dt>{t("facts.address")}</dt>
                <dd>
                  {clinic ? [clinic.address, whereInside(clinic)].filter(Boolean).join(", ") || t("facts.askUnit") : t("facts.askUnit")}
                </dd>
              </div>
              <div>
                <dt>{t("facts.booked")}</dt>
                <dd>{words.day(appointment.createdAt)}</dd>
              </div>
              <div>
                <dt>{t("facts.by")}</dt>
                <dd>{t(bookedKey(appointment) as "by.online")}</dd>
              </div>
              <FeeRecord appointmentId={id} state={appointment.state} />
            </dl>
          </section>

          <section className="visit-card" aria-labelledby="activity-title">
            <h3 id="activity-title">{t("activity.title")}</h3>
            <VisitHistory
              appointmentId={id}
              audience="patient"
              refresh={`${appointment.state}-${appointment.startAt}`}
              fallback={
                <>
                  <li>
                    <span className="timeline-dot dot-done">
                      <CheckMark size={11} />
                    </span>
                    <span>
                      <span className="timeline-title">{t("activity.booked")}</span>
                      <span className="timeline-sub">
                        {words.day(appointment.createdAt)}, {clock.time(appointment.createdAt)}
                      </span>
                    </span>
                  </li>
                  {contact.email && (
                    <li>
                      <span className="timeline-dot dot-blue-tint">
                        <Mail size={11} />
                      </span>
                      <span>
                        <span className="timeline-title">{t("activity.emailed")}</span>
                        <span className="timeline-sub">
                          {words.day(appointment.createdAt)}, {clock.time(appointment.createdAt)}
                        </span>
                      </span>
                    </li>
                  )}
                  {off && (
                    <li>
                      <span className={`timeline-dot ${cancelled ? "dot-red" : "dot-amber-tint"}`}>
                        {cancelled ? <Close size={11} /> : <Alert size={11} />}
                      </span>
                      <span>
                        <span className="timeline-title">{status.label}</span>
                        <span className="timeline-sub">{t(cancelled ? "activity.freed" : "activity.lost")}</span>
                      </span>
                    </li>
                  )}
                </>
              }
            >
              {!off && (
                <li>
                  <span className="timeline-dot dot-amber-tint">
                    <Bell size={11} />
                  </span>
                  <span>
                    <span className="timeline-title">
                      {t(reminder ? (reminder.getTime() > Date.now() ? "activity.smsSet" : "activity.sms") : "activity.smsNow")}
                    </span>
                    <span className="timeline-sub">
                      {reminder
                        ? t("activity.before", { count: lead, day: words.day(reminder), time: clock.time(reminder) })
                        : t("activity.tooSoon", { count: lead })}
                    </span>
                  </span>
                </li>
              )}
            </VisitHistory>
          </section>
        </div>
      </div>

      {/* The page asks for an answer: calling the visit off comes after everything else. */}
      {canCancel && ask && (
        <RippleButton className="visit-key visit-key-off visit-key-last" onClick={onCancel}>
          <Close size={20} />
          {t("do.cancel")}
        </RippleButton>
      )}
    </>
  );
}
