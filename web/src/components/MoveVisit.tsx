/**
 * Move a visit to another time (FR-VIS-07), for the patient and for the desk.
 *
 * The product's one pop-up (Sheet.tsx) around the day and time pickers of Find
 * care. The visit keeps its reference and its clinician; only the time changes.
 * The desk also says why, and whose move it is, because a move the institution makes is
 * recorded against the institution (FR-VIS-05, FR-MSR-06). A patient need
 * not give a reason.
 *
 * Free times come from the same week search Find care uses, so what is
 * offered is what the server would accept. The visit's own time shows as
 * taken, which is true until the move lands.
 */

import type { TFunction } from "i18next";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { type Appointment, type AppointmentType, clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { Notice, RippleButton } from "./controls";
import { Clock } from "./icons";
import { MOVE_REASONS, type Side, type VisitReason } from "./visitReasons";
import { failureText, lost, readBack } from "./refusals";
import { Go, Sheet } from "./Sheet";
import { VisitLine } from "./VisitLine";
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
  who: { label: string };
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

  const typeId = appointment.appointmentTypeId;
  const clinicianId = appointment.clinicianProfileId ?? "";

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
      const unsure = lost(caught);
      if (unsure) {
        const now = await readBack(appointment.appointmentId);
        if (now && Date.parse(now.startAt) === Date.parse(slot.startAt)) {
          onMoved(now);
          return;
        }
      }
      const why = failureText(t, caught, t("move.failed"), byStaff ? "staff" : "patient");
      setFailure(unsure ? why : t("move.unchanged", { why }));
      setBusy(false);
      // The time may have been taken; read the week again.
      setFresh((n) => n + 1);
      setSlot(null);
    }
  }

  return (
    <Sheet
      className="visit-sheet"
      title={t("move.title")}
      lede={byStaff ? t("move.ledeStaff", { told: toldText(t, appointment, "CLINIC", who.label) }) : t("move.ledePatient")}
      icon={Clock}
      held={busy}
      focus="[role=dialog]"
      onClose={onClose}
      foot={
        <>
          <RippleButton className="people-pill" disabled={busy} onClick={onClose}>
            {t("move.keep")}
          </RippleButton>
          <Go
            form="move-form"
            busy={busy}
            disabled={!ready}
            busyText={t("move.doing")}
            text={slot ? t("move.doTo", { time: clock.time(slot.startAt), day: dayShort(slot.startAt, lng) }) : t("move.do")}
          />
        </>
      }
    >
      <VisitLine instant={appointment.startAt} lng={lng} name={who.label}>
        {[
          `${dayShort(appointment.startAt, lng)}, ${clock.time(appointment.startAt)}`,
          withWhom,
          byStaff && type?.name,
          byStaff && appointment.reference,
        ]
          .filter(Boolean)
          .join(" · ")}
      </VisitLine>

      <form id="move-form" className="visit-move" onSubmit={move}>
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
          <div className="visit-why">
            <h3 id="move-reason-label">{t("reason.label")}</h3>
            <div className="visit-reasons" role="radiogroup" aria-labelledby="move-reason-label">
              {MOVE_REASONS.map((option) => (
                <RippleButton
                  key={option.label}
                  role="radio"
                  aria-checked={reason?.label === option.label}
                  className={reason?.label === option.label ? "visit-reason-on" : undefined}
                  onClick={() => setReason(option)}
                >
                  {t(`reason.${option.key}`)}
                </RippleButton>
              ))}
            </div>
            {reason?.by === null && (
              <div className="visit-whose" role="radiogroup" aria-label={t("move.whoseLabel")}>
                <span>{t("move.whose")}</span>
                <div className="visit-reasons">
                  {(["PATIENT", "CLINIC"] as const).map((choice) => (
                    <RippleButton
                      key={choice}
                      role="radio"
                      aria-checked={other === choice}
                      className={other === choice ? "visit-reason-on" : undefined}
                      onClick={() => setOther(choice)}
                    >
                      {t(choice === "PATIENT" ? "move.patient" : "move.hospital")}
                    </RippleButton>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {/* The desk writes only for "Other"; a patient may always say why. */}
        {(!byStaff || reason?.by === null) && (
          <textarea
            className="visit-note"
            aria-label={t("reason.note")}
            placeholder={t(byStaff ? "move.why" : "move.whyPatient")}
            maxLength={400}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}
