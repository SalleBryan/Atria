import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiError } from "../api/client";
import { startPolling } from "../api/network";
import { clock } from "../patient/data";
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
  /** How it was paid; a mobile payment carries none. */
  method?: "CASH";
  takenAt?: string;
  /** Who took the cash, for staff only. */
  takenBy?: string | null;
}

const money = (amount: number, currency: string | null, lng: string) =>
  `${new Intl.NumberFormat(lng.startsWith("fr") ? "fr-FR" : "en-GB").format(amount)} ${currency ?? "XAF"}`;
const OPEN = ["INITIATING", "CREATED", "PENDING", "INITIATION_UNKNOWN"];
/** The visit did not happen, so an unpaid fee is not asked for; what a late cancellation leaves is on the fee record. */
const NOTHING_OWED = ["DISRUPTED", "NO_SHOW", "PATIENT_CANCELLED", "CLINIC_CANCELLED", "REQUESTED", "DECLINED"];
const RETRY = ["FAILED", "EXPIRED", "INITIATION_REJECTED"];

/** What the payer can do about a payment that did not start: the number, another way, or another try. */
function whyNot(caught: unknown) {
  const status = caught instanceof ApiError ? caught.status : 0;
  return status === 400 ? "pay.numberHint" : status === 409 ? "pay.refused" : "pay.notStarted";
}

function usePayment(appointmentId: string, poll = false) {
  const { t } = useTranslation("visitPage");
  const path = `/appointments/${encodeURIComponent(appointmentId)}/payment`;
  const [loaded, setLoaded] = useState<AppointmentPayment | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const payment = loaded?.appointmentId === appointmentId ? loaded : null;
  const open = !!payment && !payment.paid && OPEN.includes(payment.status);
  const read = useCallback(() => api<AppointmentPayment>(path), [path]);

  useEffect(() => {
    let live = true;
    void read()
      .then((found) => live && setLoaded(found))
      .catch(() => undefined)
      .finally(() => live && setAsked(appointmentId));
    return () => {
      live = false;
    };
  }, [read, appointmentId]);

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
      const found = await read();
      setLoaded(found);
      return found;
    } catch {
      setFailure(t("fee.unread"));
      return null;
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
        setFailure(t(whyNot(caught)));
      }
    } finally {
      setBusy(false);
    }
  }

  // One press is one payment, however often it has to be sent.
  const attempt = useRef<string | null>(null);
  /** The desk took the fee in cash (ADR 0036). Says why not, or null when it is recorded. */
  async function takeCash(): Promise<string | null> {
    attempt.current ??= crypto.randomUUID();
    try {
      setLoaded(await api<AppointmentPayment>(`${path}/cash`, { method: "POST", json: { attemptId: attempt.current } }));
      attempt.current = null;
      return null;
    } catch (caught) {
      const found = await read().catch(() => null);
      if (found) setLoaded(found);
      if (found?.method === "CASH" && found.paid) {
        attempt.current = null;
        return null;
      }
      if (!(caught instanceof ApiError)) return t("cash.lost");
      attempt.current = null;
      return t(found?.paid ? "cash.alreadyPaid" : found && OPEN.includes(found.status) ? "cash.waiting" : "cash.notTaken");
    }
  }

  async function undoCash(reason: string): Promise<string | null> {
    try {
      setLoaded(await api<AppointmentPayment>(`${path}/cash/undo`, { method: "POST", json: { reason } }));
      return null;
    } catch {
      const found = await read().catch(() => null);
      if (found) setLoaded(found);
      return found && found.method === "CASH" && !found.paid ? null : t("cash.notUndone");
    }
  }

  return { payment, read: asked === appointmentId, open, busy, failure, check, start, takeCash, undoCash };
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
  const { t, i18n } = useTranslation("visitPage");
  const { payment, open, busy, failure, start } = usePayment(appointmentId, true);
  const [phone, setPhone] = useState("");
  const field = useId();
  if (!payment || payment.amount == null || payment.amount <= 0) return null;
  if (!payment.paid && !open && (!asks || payment.amount < 100)) return null;
  const owed = money(payment.amount, payment.currency, i18n.resolvedLanguage ?? i18n.language);
  const failed = !payment.paid && !open && RETRY.includes(payment.status);
  const sent = payment.status === "PENDING" || payment.status === "CREATED";
  const standing = payment.paid
    ? { label: t("pay.isPaid"), tone: "confirmed" }
    : open
      ? { label: t("pay.isWaiting"), tone: "awaiting" }
      : failed
        ? { label: t("pay.isFailed"), tone: "cancelled" }
        : { label: t("pay.isUnpaid"), tone: "neutral" };

  return (
    <section className="panel inner-card pay-card" aria-labelledby={`${field}-title`}>
      <div className="pay-head">
        <h3 id={`${field}-title`}>{t("pay.title")}</h3>
        <span className={`chip chip-${standing.tone}`}>{standing.label}</span>
      </div>
      <p className="pay-what">
        <span>{service ?? t("pay.thisVisit")}</span>
        <strong>{owed}</strong>
      </p>
      {payment.paid ? (
        <p className="pay-fee-paid" role="status">
          <CheckMark size={15} />
          {t(payment.method === "CASH" ? "pay.paidCash" : "pay.paidLine", { amount: owed })}
        </p>
      ) : open ? (
        <p className="pay-fee-waiting" role="status">
          <LoadingIndicator size={26} label={t("pay.waitingFor")} />
          <span>
            {sent
              ? `${t("pay.approve")}${payment.payerPhone ? ` ${t("pay.prompt", { phone: payment.payerPhone })}` : ""}`
              : t("pay.unsure")}{" "}
            {t("pay.updates")}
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
              {t("pay.failed")}
            </Notice>
          ) : (
            <p className="pay-fee-note">{t("pay.ways")}</p>
          )}
          <div className="field">
            <label className="field-label" htmlFor={field}>
              {t("pay.number")}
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
              {t("pay.numberHint")}
            </p>
          </div>
          <RippleButton type="submit" className="tonal-button" disabled={busy || !phone.trim()} aria-busy={busy || undefined}>
            {busy ? <LoadingIndicator size={20} label={t("pay.sending")} /> : null}
            {busy ? t("pay.sending") : t("pay.pay", { amount: owed })}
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

/**
 * The desk's side: what a visit's fee is and where it stands. An unpaid fee is
 * owed only where the visit went ahead or still will. `read` says the answer is
 * in, so a page can wait for it rather than move when it comes.
 */
export function useDeskFee(appointmentId: string, state: string | undefined) {
  const { i18n } = useTranslation("visitPage");
  const { payment, read, open, busy, failure, check, takeCash, undoCash } = usePayment(appointmentId);
  const shown = !!payment && !!payment.amount && payment.amount > 0 && (payment.paid || open || !NOTHING_OWED.includes(state ?? ""));
  if (!shown) return { read, fee: null };
  const amount = money(payment.amount ?? 0, payment.currency, i18n.resolvedLanguage ?? i18n.language);
  const cash = payment.paid && payment.method === "CASH" ? { at: payment.takenAt ?? null, by: payment.takenBy ?? null } : null;
  return {
    read,
    fee: { amount, paid: payment.paid, cash, open, payerPhone: payment.payerPhone, busy, failure, check, takeCash, undoCash },
  };
}
export type DeskFee = NonNullable<ReturnType<typeof useDeskFee>["fee"]>;

/** The fee as a row of the visit's facts. `onCash` is for who may take it in cash. */
export function FeePayment({ fee, onCash }: { fee: DeskFee; onCash?: () => void }) {
  const { t } = useTranslation("visitPage");
  const said = fee.cash
    ? t(fee.cash.by ? "cash.takenBy" : "cash.taken", {
        amount: fee.amount,
        name: fee.cash.by,
        time: fee.cash.at ? clock.time(fee.cash.at) : "",
      })
    : fee.paid
      ? `${t("fee.paid", { amount: fee.amount })}${fee.payerPhone ? ` (${fee.payerPhone})` : ""}`
      : fee.open
        ? t("fee.waiting", { amount: fee.amount })
        : t("fee.owed", { amount: fee.amount });
  return (
    <div>
      <dt>{t("fee.payment")}</dt>
      <dd>
        <span className={fee.paid ? "said-good" : undefined}>{said}</span>
        {!fee.paid && (
          <button type="button" className="link-button" disabled={fee.busy} onClick={() => void fee.check()}>
            {fee.busy ? t("fee.checking") : t("fee.check")}
          </button>
        )}
        {!fee.paid && !fee.open && onCash && (
          <button type="button" className="link-button" disabled={fee.busy} onClick={onCash}>
            {t("cash.do")}
          </button>
        )}
        {fee.failure && <span role="alert">{fee.failure}</span>}
      </dd>
    </div>
  );
}
