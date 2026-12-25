/**
 * Move a visit to another time (FR-VIS-07), for the patient and for the desk.
 *
 * There is no frame for it; it extends the cancel dialog (69:2) and the day
 * and time pickers of Find care, so it reads as the same product. The visit
 * keeps its reference and its clinician; only the time changes. The desk also
 * says why, and whose move it is, because a move the institution makes is
 * recorded against the institution (FR-VIS-05, FR-MSR-06). A patient need
 * not give a reason.
 *
 * Free times come from the same week search Find care uses, so what is
 * offered is what the server would accept. The visit's own time shows as
 * taken, which is true until the move lands.
 */

import type { TFunction } from "i18next";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { type Appointment, type AppointmentType, clock, initials } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { Notice } from "./controls";
import { Clock, Close } from "./icons";
import { LoadingIndicator } from "./LoadingIndicator";
import { MOVE_REASONS, type Side, type VisitReason } from "./visitReasons";
import { refusalText } from "./refusals";
import { type Slot, WeekSlots } from "./WeekSlots";

/**
 * How the patient learns of a change staff made to their visit, as the sender
 * does it (services/notify/sender.py): by email, or by text when they have no
 * address and the change was the hospital's. Said from what is on their record.
 */
export function toldText(t: TFunction<"visitPage">, visit: Appointment, by: Side, name: string): string {
  const how = visit.patientHasEmail !== false ? "email" : by === "PATIENT" ? "none" : visit.patientPhone ? "text" : "nobody";
  return t(`told.${how}`, { name });
}

function sentence(text: string): string {
  const trimmed = text.trim();
  const capitalised = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capitalised) ? capitalised : `${capitalised}.`;
}

export function MoveVisit({
  appointment,
  type,
  who,
  withWhom,
  byStaff,
  onClose,
  onMoved,
}: {
  appointment: Appointment;
  type: AppointmentType | undefined;
  /** The patient's name for the desk, or the clinician's for the patient. */
  who: { givenName?: string | null; familyName?: string | null; label: string };
  withWhom: string;
  byStaff: boolean;
  onClose: () => void;
  onMoved: (moved: Appointment) => void;
}) {
  const { t, i18n } = useTranslation("visitPage");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const [fresh, setFresh] = useState(0);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [reason, setReason] = useState<VisitReason | null>(null);
  const [other, setOther] = useState<Side | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  const typeId = appointment.appointmentTypeId;
  const clinicianId = appointment.clinicianProfileId ?? "";

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const by = reason?.by ?? other;
  const ready = Boolean(slot) && (!byStaff || Boolean(reason && by && (reason.by !== null || note.trim())));

  async function move(event: FormEvent) {
    event.preventDefault();
    if (!slot || !ready) return;
    setBusy(true);
    setFailure(null);
    const written = reason ? (reason.by === null && note.trim() ? `${reason.label}: ${note.trim()}` : reason.label) : note.trim();
    try {
      const moved = await api<Appointment>(`/appointments/${appointment.appointmentId}/reschedule`, {
        method: "POST",
        json: byStaff
          ? { startAt: slot.startAt, rescheduledBy: by, reason: written }
          : {
              startAt: slot.startAt,
              ...(written ? { reason: written } : {}),
            },
      });
      onMoved(moved);
    } catch (caught) {
      const why =
        refusalText(t, caught, byStaff ? "staff" : "patient") ?? sentence(caught instanceof Error ? caught.message : t("move.failed"));
      setFailure(t("move.unchanged", { why }));
      setBusy(false);
      // The time may have been taken; read the week again.
      setFresh((n) => n + 1);
      setSlot(null);
    }
  }

  return createPortal(
    <div className="scrim" onClick={() => !busy && onClose()}>
      <div
        ref={dialog}
        className="dialog staff-dialog move-dialog vp-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="move-scroll">
          <button type="button" className="icon-button dialog-close" aria-label={t("move.close")} onClick={onClose} disabled={busy}>
            <Close size={16} />
          </button>
          <span className="dialog-icon dialog-icon-blue" aria-hidden="true">
            <Clock size={22} />
          </span>
          <h2 id="move-title">{t("move.title")}</h2>
          <p className="dialog-lede">
            {byStaff ? t("move.ledeStaff", { told: toldText(t, appointment, "CLINIC", who.label) }) : t("move.ledePatient")}
          </p>
          <div className="dialog-visit">
            <span className="clinician-avatar" style={{ background: "var(--gradient-primary)" }} aria-hidden="true">
              {initials(who.givenName, who.familyName) || "?"}
            </span>
            <span className="dialog-visit-text">
              <span className="clinician-name">{who.label}</span>
              <span className="who-sub">{[appointment.reference, withWhom, type?.name].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="dialog-when">
              <span>{t("move.bookedFor", { time: clock.time(appointment.startAt) })}</span>
              <span>{dayShort(appointment.startAt, lng)}</span>
            </span>
          </div>

          <form id="move-form" onSubmit={move}>
            <WeekSlots
              clinicianId={clinicianId}
              typeId={typeId}
              slot={slot}
              onSlot={setSlot}
              dayLabel={t("move.day")}
              timeLabel={t("move.time")}
              fresh={fresh}
              onFailure={setFailure}
            />

            {byStaff && (
              <>
                <p className="dialog-label" id="move-reason-label">
                  {t("reason.label")}
                </p>
                <div className="chips" role="radiogroup" aria-labelledby="move-reason-label">
                  {MOVE_REASONS.map((option) => (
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
                  <div className="who-called" role="radiogroup" aria-label={t("move.whoseLabel")}>
                    <span>{t("move.whose")}</span>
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
                          {t(choice === "PATIENT" ? "move.patient" : "move.hospital")}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
            {/* The desk writes only for "Other"; a patient may always say why. */}
            {(!byStaff || reason?.by === null) && (
              <textarea
                className="dialog-text"
                aria-label={t("reason.note")}
                placeholder={t(byStaff ? "move.why" : "move.whyPatient")}
                maxLength={400}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}

            {failure && <Notice tone="error">{failure}</Notice>}
          </form>
        </div>
        <div className="dialog-actions move-actions">
          <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
            {t("move.keep")}
          </button>
          <button type="submit" form="move-form" className="staff-primary" disabled={busy || !ready} aria-busy={busy || undefined}>
            {busy ? <LoadingIndicator size={20} label={t("move.doing")} /> : null}
            {busy
              ? t("move.doing")
              : slot
                ? t("move.doTo", { time: clock.time(slot.startAt), day: dayShort(slot.startAt, lng) })
                : t("move.do")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
