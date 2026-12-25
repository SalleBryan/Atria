import { useCallback, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { startPolling } from "../api/network";
import { Notice, RippleButton } from "./controls";
import { CheckMark, Phone } from "./icons";
import { LoadingIndicator } from "./LoadingIndicator";

interface AppointmentPayment {
  appointmentId: string;
  status: string;
  paid: boolean;
  amount: number | null;
  currency: string | null;
  payerPhone?: string;
}

const money = (amount: number, currency: string | null) => `${new Intl.NumberFormat("en-GB").format(amount)} ${currency ?? "XAF"}`;
const OPEN = ["INITIATING", "CREATED", "PENDING", "INITIATION_UNKNOWN"];
/** The visit did not happen, so an unpaid fee is not asked for; what a late cancellation leaves is on the fee record. */
const NOTHING_OWED = ["DISRUPTED", "NO_SHOW", "PATIENT_CANCELLED", "CLINIC_CANCELLED", "REQUESTED", "DECLINED"];
const RETRY = ["FAILED", "EXPIRED", "INITIATION_REJECTED"];

function usePayment(appointmentId: string, poll = false) {
  const path = `/appointments/${encodeURIComponent(appointmentId)}/payment`;
  const [loaded, setLoaded] = useState<AppointmentPayment | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const payment = loaded?.appointmentId === appointmentId ? loaded : null;
  const open = !!payment && !payment.paid && OPEN.includes(payment.status);
  const read = useCallback(() => api<AppointmentPayment>(path), [path]);

  useEffect(() => {
    let live = true;
    void read()
      .then((found) => live && setLoaded(found))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [read]);

  useEffect(() => {
    if (!poll || !open) return;
    let live = true;
    const stop = startPolling(async () => {
      const found = await read();
      if (live) setLoaded(found);
    }, 5000);
    return () => {
      live = false;
      stop();
    };
  }, [open, poll, read]);

  async function check() {
    setBusy(true);
    setFailure(null);
    try {
      setLoaded(await read());
    } catch {
      setFailure("We could not check the payment. Try again in a few seconds.");
    } finally {
      setBusy(false);
    }
  }

  async function start(phone: string) {
    setBusy(true);
    setFailure(null);
    try {
      setLoaded(await api<AppointmentPayment>(path, { method: "POST", json: { attemptId: crypto.randomUUID(), phone } }));
    } catch (caught) {
      // A prompt can be sent even when the POST response is lost.
      const found = await read().catch(() => null);
      if (found) setLoaded(found);
      if (!found?.paid && !OPEN.includes(found?.status ?? "")) {
        setFailure(caught instanceof Error && caught.message ? caught.message : "We could not start the payment.");
      }
    } finally {
      setBusy(false);
    }
  }

  return { payment, open, busy, failure, check, start };
}

/**
 * The patient's side: what the fee is for, that it can be paid at the hospital
 * as well, and where a mobile money payment stands. Nothing is shown where
 * there is no fee, or where the hospital does not take mobile money.
 *
 * A payment made, or on its way, is shown whatever became of the visit: money
 * that left a patient's phone never disappears from its page. It is asked for
 * only while the visit is going ahead (`asks`).
 */
export function PayFee({ appointmentId, service, asks }: { appointmentId: string; service?: string; asks: boolean }) {
  const { payment, open, busy, failure, start } = usePayment(appointmentId, true);
  const [phone, setPhone] = useState("");
  const field = useId();
  if (!payment || payment.amount == null || payment.amount <= 0) return null;
  if (!payment.paid && !open && (!asks || payment.amount < 100)) return null;
  const owed = money(payment.amount, payment.currency);
  const failed = !payment.paid && !open && RETRY.includes(payment.status);
  const sent = payment.status === "PENDING" || payment.status === "CREATED";
  const standing = payment.paid
    ? { label: "Paid", tone: "confirmed" }
    : open
      ? { label: "Waiting", tone: "awaiting" }
      : failed
        ? { label: "Did not go through", tone: "cancelled" }
        : { label: "Not paid", tone: "neutral" };

  return (
    <section className="panel inner-card pay-card" aria-labelledby={`${field}-title`}>
      <div className="pay-head">
        <h3 id={`${field}-title`}>Visit fee</h3>
        <span className={`chip chip-${standing.tone}`}>{standing.label}</span>
      </div>
      <p className="pay-what">
        <span>{service ?? "This visit"}</span>
        <strong>{owed}</strong>
      </p>
      {payment.paid ? (
        <p className="pay-fee-paid" role="status">
          <CheckMark size={15} />
          Fee paid, {owed}.
        </p>
      ) : open ? (
        <p className="pay-fee-waiting" role="status">
          <LoadingIndicator size={26} label="Waiting for the payment" />
          <span>
            {sent
              ? `Approve the payment on your phone.${payment.payerPhone ? ` We sent a prompt to ${payment.payerPhone}.` : ""}`
              : "We are checking whether the payment prompt was sent."}{" "}
            This updates here by itself.
          </span>
        </p>
      ) : (
        <form
          className="pay-fee"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void start(phone.trim());
          }}
        >
          {failed ? (
            <Notice tone="error" role="status">
              The payment did not go through. You can try again, or pay at the hospital.
            </Notice>
          ) : (
            <p className="pay-fee-note">You can pay at the hospital on the day, or now with mobile money.</p>
          )}
          <div className="field">
            <label className="field-label" htmlFor={field}>
              Mobile money number
            </label>
            <div className="input">
              <span className="input-icon" aria-hidden="true">
                <Phone size={17} />
              </span>
              <input
                id={field}
                type="tel"
                autoComplete="tel"
                required
                disabled={busy}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                aria-describedby={`${field}-hint`}
              />
            </div>
            <p className="field-hint" id={`${field}-hint`}>
              Enter a Cameroon mobile number, for example 6 70 00 00 00.
            </p>
          </div>
          <RippleButton type="submit" className="tonal-button" disabled={busy || !phone.trim()} aria-busy={busy || undefined}>
            {busy ? <LoadingIndicator size={20} label="Sending" /> : null}
            {busy ? "Sending payment prompt" : `Pay ${owed} with mobile money`}
          </RippleButton>
          {failure && (
            <p className="field-error" role="alert">
              {failure}
            </p>
          )}
        </form>
      )}
    </section>
  );
}

/** The desk's side. An unpaid fee is owed only where the visit went ahead or still will. */
export function FeePayment({ appointmentId, state }: { appointmentId: string; state: string }) {
  const { t } = useTranslation("visitPage");
  const { payment, open, busy, failure, check } = usePayment(appointmentId);
  if (!payment || payment.amount == null || payment.amount <= 0) return null;
  if (!payment.paid && !open && NOTHING_OWED.includes(state)) return null;
  const owed = money(payment.amount, payment.currency);
  const said = payment.paid
    ? `${t("fee.paid", { amount: owed })}${payment.payerPhone ? ` (${payment.payerPhone})` : ""}`
    : open
      ? t("fee.waiting")
      : t("fee.owed", { amount: owed });
  return (
    <div>
      <dt>{t("fee.payment")}</dt>
      <dd>
        <span className={payment.paid ? "fee-paid" : undefined}>{said}</span>.{" "}
        {!payment.paid && (
          <button type="button" className="link-button" disabled={busy} onClick={() => void check()}>
            {busy ? t("fee.checking") : t("fee.check")}
          </button>
        )}
        {failure ? ` ${t("fee.unread")}` : null}
      </dd>
    </div>
  );
}
