/**
 * Cancelling a visit, or giving up a place in the queue (FR-VIS-03).
 *
 * The patient reads what cancelling now would record before they confirm: in
 * time or late, against the visit type's notice period (D-07), and what
 * becomes of the fee (FR-MSR-06). A time the hospital took away is never late.
 * Keeping the visit is the answer under the cursor when it opens; a reason may
 * be given and is never asked for.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { Alert, Calendar, CheckMark } from "../components/icons";
import { failureText, lost, readBack } from "../components/refusals";
import { Go, Sheet } from "../components/Sheet";
import { VisitLine } from "../components/VisitLine";
import { PATIENT_REASONS } from "../components/visitReasons";
import { type Appointment, join, useContact, usePatientData } from "./data";
import { useVisitWords } from "./visitWords";

type Reason = (typeof PATIENT_REASONS)[number];

const DEFAULT_WINDOW_MINUTES = 1440;

interface CancellationPreview {
  outcome: string;
  entitlement: "FULL" | "PARTIAL" | "NONE";
  amountMinor: number | null;
  currency: string | null;
  freeUntil: string;
}

const TONE = { FULL: "confirmed", PARTIAL: "awaiting", NONE: "neutral" } as const;

export function CancelVisit({
  appointment,
  onClose,
  onCancelled,
}: {
  appointment: Appointment;
  onClose: () => void;
  onCancelled: (message: string) => Promise<void>;
}) {
  const { t } = useTranslation("visits");
  const { t: tv } = useTranslation("visitPage");
  const { state } = usePatientData();
  const contact = useContact();
  const words = useVisitWords();
  const [reason, setReason] = useState<Reason | null>(null);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // What cancelling now would record, from the server, shown before the confirm.
  const [preview, setPreview] = useState<CancellationPreview | null>(null);
  useEffect(() => {
    let live = true;
    api<{ cancellationPreview?: CancellationPreview | null }>(`/appointments/${appointment.appointmentId}`)
      .then((found) => live && setPreview(found.cancellationPreview ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [appointment.appointmentId]);

  if (state.status !== "ready") return null;
  const joined = join(state.data, appointment);
  const ticket = Boolean(appointment.sessionId);
  const hours = (appointment.cancellationWindowMinutes ?? joined.type?.cancellationWindowMinutes ?? DEFAULT_WINDOW_MINUTES) / 60;
  const ahead = (Date.parse(appointment.startAt) - Date.now()) / 3600000;
  // A time the hospital took away is never the patient's late cancellation (core/booking.cancellation).
  const disrupted = appointment.state === "DISRUPTED";
  const late = !disrupted && ahead < hours;
  const flagged = !disrupted && (preview ? preview.entitlement !== "FULL" : late);
  const refund = preview?.entitlement ?? (late ? "PARTIAL" : "FULL");
  const away =
    ahead >= 48 ? t("cancel.days", { count: Math.round(ahead / 24) }) : t("cancel.hours", { count: Math.max(1, Math.round(ahead)) });
  const said = disrupted ? "lost" : late ? "late" : "inTime";
  const reference = appointment.reference;

  const cancelled = (outcome: string) => {
    const wasLate = outcome === "CANCELLED_LATE";
    if (ticket) return onCancelled(tv(wasLate ? "giveUp.saidLate" : "giveUp.said", { reference }));
    return onCancelled(t(wasLate ? "said.cancelledLate" : "said.cancelled", { reference, hours }));
  };

  async function cancel() {
    setBusy(true);
    setFailure(null);
    const written = other.trim();
    try {
      const result = await api<{ outcome: string }>(`/appointments/${appointment.appointmentId}`, {
        method: "DELETE",
        json: reason ? { reason: reason.key === "other" && written ? `${reason.label}: ${written}` : reason.label } : {},
      });
      await cancelled(result.outcome);
    } catch (caught) {
      if (lost(caught) && (await readBack(appointment.appointmentId))?.state.endsWith("CANCELLED")) {
        await cancelled(late ? "CANCELLED_LATE" : "CANCELLED_IN_WINDOW");
        return;
      }
      setFailure(failureText(tv, caught, tv("cancel.failed"), "patient"));
      setBusy(false);
    }
  }

  return (
    <Sheet
      className="visit-sheet"
      title={ticket ? tv("giveUp.title") : t("cancel.title")}
      lede={disrupted ? t("cancel.ledeLost") : ticket ? `${tv("giveUp.lede")}.` : t(contact.email ? "cancel.ledeEmail" : "cancel.lede")}
      icon={Calendar}
      held={busy}
      focus="[data-keep]"
      onClose={onClose}
      foot={
        <>
          <RippleButton className="people-pill" data-keep disabled={busy} onClick={onClose}>
            {ticket ? tv("giveUp.keep") : t("cancel.keep")}
          </RippleButton>
          <Go
            danger
            busy={busy}
            text={ticket ? tv("giveUp.do") : t("cancel.do")}
            busyText={ticket ? tv("giveUp.doing") : t("cancel.doing")}
            onClick={() => void cancel()}
          />
        </>
      }
    >
      <VisitLine instant={appointment.startAt} lng={words.lng} name={words.name(appointment, joined)}>
        {[words.at(appointment.startAt), joined.clinic?.name].filter(Boolean).join(" · ")}
      </VisitLine>

      <section className={`visit-terms${flagged ? " visit-terms-late" : ""}`}>
        <span className="visit-terms-icon" aria-hidden="true">
          {flagged ? <Alert size={18} /> : <CheckMark size={18} />}
        </span>
        <div>
          <h3>{t(`cancel.${said}`)}</h3>
          <p>{t(`cancel.${said}Body`, { away, hours })}</p>
          <p className="visit-terms-fee">
            <span className={`chip chip-${TONE[refund]}`}>{tv(`fee.${refund}`)}</span>
            {preview?.amountMinor != null && (
              <b>
                {t("cancel.fee", {
                  amount: `${new Intl.NumberFormat(words.lng === "fr" ? "fr-FR" : "en-GB").format(preview.amountMinor)} ${preview.currency ?? "XAF"}`,
                })}
              </b>
            )}
          </p>
          <p>
            {t(`cancel.${refund}`)} {t("cancel.record")}
          </p>
        </div>
      </section>

      <div className="visit-why">
        <h3 id="cancel-why">{t("cancel.why")}</h3>
        <div className="visit-reasons" role="radiogroup" aria-labelledby="cancel-why">
          {PATIENT_REASONS.map((option) => (
            <RippleButton
              key={option.key}
              role="radio"
              aria-checked={reason === option}
              className={reason === option ? "visit-reason-on" : undefined}
              onClick={() => setReason((current) => (current === option ? null : option))}
            >
              {tv(`reason.${option.key}`)}
            </RippleButton>
          ))}
        </div>
        {reason?.key === "other" && (
          <textarea
            className="visit-note"
            aria-label={t("cancel.otherLabel")}
            placeholder={t("cancel.otherHint")}
            maxLength={300}
            autoFocus
            value={other}
            onChange={(event) => setOther(event.target.value)}
          />
        )}
      </div>
      {failure && <Notice tone="error">{failure}</Notice>}
    </Sheet>
  );
}
