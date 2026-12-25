/**
 * "Desktop · Cancel dialog" (69:2): the desk cancels a visit (FR-VIS-03).
 *
 * Staff must say who called the visit off, because the two land in different
 * states and owe the patient different things (D-07): a clinic cancellation
 * keeps the patient's full entitlement, and a patient's is late inside the
 * type's cancellation window. So every reason on the frame carries its
 * answer, "Other" asks outright, and the dialog states the outcome before the
 * desk confirms it.
 *
 * The frame's "Tell the patient" switches are Phase 2 preferences, and the
 * waitlist is Phase 2 too. What Phase 1 does is stated instead: the reminder
 * is removed and a cancellation email goes to the patient (FR-VIS-04).
 */

import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { Notice } from "../components/controls";
import { Alert, Calendar, Info, Mail } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { toldText } from "../components/MoveVisit";
import { CANCEL_REASONS, type Side, type VisitReason } from "../components/visitReasons";
import { type Appointment, type AppointmentType, type Clinician, clock, initials } from "../patient/data";
import { dayLong } from "../patient/homeText";
import { doctor, fullName, noonOf, type PatientName } from "./data";
import { sentence } from "./labels";

export function CancelVisit({
  appointment,
  patient,
  clinician,
  type,
  onClose,
  onCancelled,
}: {
  appointment: Appointment;
  patient: PatientName;
  clinician: Clinician | undefined;
  type: AppointmentType | undefined;
  onClose: () => void;
  onCancelled: (message: string) => void;
}) {
  const { t, i18n } = useTranslation("visitPage");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const [reason, setReason] = useState<VisitReason | null>(null);
  const [other, setOther] = useState<Side | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const by = reason?.by ?? other;
  const windowHours = (type?.cancellationWindowMinutes ?? 1440) / 60;
  // The hospital took this time away, so it is never the patient's late cancellation.
  const disrupted = appointment.state === "DISRUPTED";
  const late = !disrupted && (Date.parse(appointment.startAt) - Date.now()) / 3600000 < windowHours;
  const name = fullName(patient, t("patient"));

  async function cancel(event: FormEvent) {
    event.preventDefault();
    if (!reason || !by || (reason.by === null && !note.trim())) return;
    setBusy(true);
    setFailure(null);
    const written = reason.by === null && note.trim() ? `${reason.label}: ${note.trim()}` : reason.label;
    try {
      await api(`/appointments/${appointment.appointmentId}`, {
        method: "DELETE",
        json: { cancelledBy: by, reason: written },
      });
      onCancelled(t("said.cancelled", { reference: appointment.reference, told: toldText(t, appointment, by, name) }));
    } catch (caught) {
      setFailure(t("cancel.unchanged", { why: sentence(caught instanceof Error ? caught.message : t("cancel.failed")) }));
      setBusy(false);
    }
  }

  return createPortal(
    <div className="scrim" onClick={() => !busy && onClose()}>
      <div
        ref={dialog}
        className="dialog staff-dialog vp-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-cancel-title"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="dialog-icon" aria-hidden="true">
          <Calendar size={22} />
        </span>
        <h2 id="staff-cancel-title">{t("cancel.title")}</h2>
        <p className="dialog-lede">{t("cancel.lede")}</p>
        <div className="dialog-visit">
          <span className="clinician-avatar" style={{ background: "var(--gradient-primary)" }} aria-hidden="true">
            {initials(patient.givenName, patient.familyName) || "?"}
          </span>
          <span className="dialog-visit-text">
            <span className="clinician-name">{name}</span>
            <span className="who-sub">{[appointment.reference, doctor(clinician, "")].filter(Boolean).join(" · ")}</span>
          </span>
          <span className="dialog-when">
            <span>{t("cancel.span", { from: clock.time(appointment.startAt), to: clock.time(appointment.endAt) })}</span>
            <span>{dayLong(noonOf(clock.isoDate(appointment.startAt)), lng)}</span>
          </span>
        </div>

        <form onSubmit={cancel}>
          <p className="dialog-label" id="staff-reason-label">
            {t("reason.label")}
          </p>
          <div className="chips" role="radiogroup" aria-labelledby="staff-reason-label">
            {CANCEL_REASONS.map((option) => (
              <button
                key={option.label}
                type="button"
                role="radio"
                aria-checked={reason?.label === option.label}
                className={`chip-choice${reason?.label === option.label ? " chip-on" : ""}`}
                onClick={() => setReason(option)}
              >
                {t(`reason.${option.key}`)}
              </button>
            ))}
          </div>

          {reason?.by === null && (
            <div className="who-called" role="radiogroup" aria-label={t("cancel.who")}>
              <span>{t("cancel.who")}</span>
              <div className="segmented">
                {(["PATIENT", "CLINIC"] as const).map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    role="radio"
                    aria-checked={other === choice}
                    className={`segment${other === choice ? " segment-on" : ""}`}
                    onClick={() => setOther(choice)}
                  >
                    {t(choice === "PATIENT" ? "reason.patient" : "reason.hospital")}
                  </button>
                ))}
              </div>
            </div>
          )}

          {reason?.by === null && (
            <textarea
              className="dialog-text"
              aria-label={t("reason.note")}
              placeholder={t("cancel.why")}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              autoFocus
            />
          )}

          {by && (
            <div className={`dialog-note${by === "PATIENT" && late ? " dialog-note-late" : " dialog-note-calm"}`}>
              {by === "PATIENT" && late ? <Alert size={15} /> : <Info size={15} />}
              <p>
                {disrupted
                  ? t("cancel.disrupted")
                  : by === "CLINIC"
                    ? t("cancel.byHospital")
                    : late
                      ? t("cancel.late", { hours: windowHours })
                      : t("cancel.inTime", { hours: windowHours })}
              </p>
            </div>
          )}

          <div className="tell-box">
            <p className="tell-title">{t("cancel.tell")}</p>
            {appointment.patientHasEmail !== false || (by !== "PATIENT" && appointment.patientPhone) ? (
              <div className="tell-row">
                <span className="activity-icon tone-blue" aria-hidden="true">
                  <Mail size={16} />
                </span>
                <span className="setting-text">
                  <span className="timeline-title">{t(appointment.patientHasEmail !== false ? "cancel.email" : "cancel.text")}</span>
                  <span className="timeline-sub">{t(appointment.patientHasEmail !== false ? "cancel.emailBody" : "cancel.textBody")}</span>
                </span>
                <span className="chip chip-booked">{t("cancel.always")}</span>
              </div>
            ) : (
              <p className="timeline-sub">{toldText(t, appointment, by ?? "CLINIC", name)}</p>
            )}
          </div>

          {failure && <Notice tone="error">{failure}</Notice>}
          <div className="dialog-actions">
            <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
              {t("cancel.keep")}
            </button>
            <button
              type="submit"
              className="danger-button"
              disabled={busy || !by || (reason?.by === null && !note.trim())}
              aria-busy={busy || undefined}
            >
              {busy ? <LoadingIndicator size={20} label={t("cancel.doing")} /> : null}
              {t(busy ? "cancel.doing" : "cancel.do")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
