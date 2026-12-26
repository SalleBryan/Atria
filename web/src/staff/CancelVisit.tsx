/**
 * The desk cancels a visit (FR-VIS-03).
 *
 * Staff must say who called the visit off, because the two land in different
 * states and owe the patient different things (D-07): a clinic cancellation
 * keeps the patient's full entitlement, and a patient's is late inside the
 * type's cancellation window. So every reason carries its answer, "Other"
 * asks outright, and the pop-up says what will be recorded, and how the
 * patient learns of it (FR-VIS-04), before the desk confirms.
 */

import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { Alert, Calendar, CheckMark, Mail, Phone } from "../components/icons";
import { toldText } from "../components/MoveVisit";
import { lost, readBack, staffFailure } from "../components/refusals";
import { Go, Sheet } from "../components/Sheet";
import { VisitLine } from "../components/VisitLine";
import { VisitWhy } from "../components/VisitWhy";
import { CANCEL_REASONS, type Side, type VisitReason } from "../components/visitReasons";
import { type Appointment, type AppointmentType, type Clinician, clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { doctor, fullName, type PatientName } from "./data";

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
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const by = reason?.by ?? (reason ? other : null);
  const hours = (appointment.cancellationWindowMinutes ?? type?.cancellationWindowMinutes ?? 1440) / 60;
  // The hospital took this time away, so it is never the patient's late cancellation.
  const disrupted = appointment.state === "DISRUPTED";
  const late = !disrupted && by === "PATIENT" && (Date.parse(appointment.startAt) - Date.now()) / 3600000 < hours;
  const outcome = disrupted ? "lost" : by === "CLINIC" ? "hospital" : late ? "late" : "inTime";
  const told = toldText(t, appointment, by ?? "CLINIC", fullName(patient, t("patient")));
  const missing = !reason ? "needReason" : !by ? "needWho" : reason.by === null && !note.trim() ? "needNote" : null;

  async function cancel(event: FormEvent) {
    event.preventDefault();
    if (missing || !reason || !by) {
      setAsked(true);
      navigator.vibrate?.([30, 40, 30]);
      form.current?.classList.remove("input-nudge");
      void form.current?.offsetWidth; // restart the animation
      form.current?.classList.add("input-nudge");
      return;
    }
    setBusy(true);
    setFailure(null);
    const done = () => onCancelled(t("said.cancelled", { reference: appointment.reference, told }));
    try {
      await api(`/appointments/${appointment.appointmentId}`, {
        method: "DELETE",
        json: { cancelledBy: by, reason: reason.by === null ? `${reason.label}: ${note.trim()}` : reason.label },
      });
      done();
    } catch (caught) {
      const unsure = lost(caught);
      if (unsure && (await readBack(appointment.appointmentId))?.state.endsWith("CANCELLED")) return done();
      const why = staffFailure(t, caught, t("cancel.failed"));
      setFailure(unsure ? why : t("cancel.unchanged", { why }));
      setBusy(false);
    }
  }

  return (
    <Sheet
      className="visit-sheet"
      title={t("cancel.title")}
      lede={t("cancel.lede")}
      icon={Calendar}
      held={busy}
      focus="[data-keep]"
      onClose={onClose}
      foot={
        <>
          <RippleButton className="people-pill" data-keep disabled={busy} onClick={onClose}>
            {t("cancel.keep")}
          </RippleButton>
          <Go danger form="cancel-form" busy={busy} text={t("cancel.do")} busyText={t("cancel.doing")} />
        </>
      }
    >
      <VisitLine instant={appointment.startAt} lng={lng} name={fullName(patient, t("patient"))}>
        {[
          `${dayShort(appointment.startAt, lng)}, ${t("cancel.span", { from: clock.time(appointment.startAt), to: clock.time(appointment.endAt) })}`,
          doctor(clinician, ""),
          appointment.reference,
        ]
          .filter(Boolean)
          .join(" · ")}
      </VisitLine>

      <form id="cancel-form" ref={form} className="visit-cancel" onSubmit={cancel}>
        <VisitWhy
          reasons={CANCEL_REASONS}
          reason={reason}
          onReason={setReason}
          whose={t("cancel.who")}
          sides={{ PATIENT: t("reason.patient"), CLINIC: t("reason.hospital") }}
          side={other}
          onSide={setOther}
        />
        {reason?.by === null && (
          <textarea
            className="visit-note"
            aria-label={t("reason.note")}
            aria-invalid={(asked && missing === "needNote") || undefined}
            placeholder={t("cancel.why")}
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
        {asked && missing && (
          <p className="field-error visit-missing" role="alert">
            {t(`cancel.${missing}`)}
          </p>
        )}
      </form>

      {by && (
        <section
          key={outcome}
          // What confirming will record is read before the button is pressed.
          ref={(terms) => terms?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })}
          className={`visit-terms visit-said${late ? " visit-terms-late" : ""}`}
          aria-live="polite"
        >
          <span className="visit-terms-icon" aria-hidden="true">
            {late ? <Alert size={18} /> : <CheckMark size={18} />}
          </span>
          <div>
            <h3>
              {t(`cancel.said.${outcome}`)}
              <span className={`chip chip-${late ? "awaiting" : "confirmed"}`}>{t(late ? "fee.PARTIAL" : "fee.FULL")}</span>
            </h3>
            <p>{t(`cancel.${{ lost: "disrupted", hospital: "byHospital", late: "late", inTime: "inTime" }[outcome]}`, { hours })}</p>
          </div>
        </section>
      )}
      <p className="ask-note">
        {appointment.patientHasEmail !== false ? <Mail size={18} /> : <Phone size={18} />}
        <span>{told}</span>
      </p>
      {failure && <Notice tone="error">{failure}</Notice>}
    </Sheet>
  );
}
