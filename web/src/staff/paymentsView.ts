/**
 * The mobile payments a person has to look into (ADR 0035): the payment
 * service never said what became of one, or a visit was paid for twice. Each
 * one the service answers for leaves by itself, so there are seldom any.
 */

import type { Me } from "../api/client";
import { can, roleOf } from "./data";
import { type Live, useLive } from "./useLive";

export interface UnresolvedPayment {
  paymentId: string;
  reason: "UNANSWERED" | "PAID_AGAIN";
  /** When it came on the list, and when the patient was asked for it. */
  since: string;
  startedAt: string | null;
  amountMinor: number;
  currency: string;
  /** Masked, as it is kept. */
  payerPhone: string | null;
  transId: string | null;
  visit: {
    appointmentId: string;
    reference: string | null;
    startAt: string | null;
    state: string | null;
    clinicId: string | null;
    patientProfileId: string;
  };
  patient: { givenName: string | null; familyName: string | null };
}

/** What became of one that was asked about again, or closed. */
export interface PaymentAnswer {
  paymentId: string;
  status: string;
  paid: boolean;
  listed: boolean;
}

/** They change by the day, not by the minute. */
const SLOW = { every: 5 * 60_000 };

export function usePayments(me: Me | null): { live: Live<{ payments: UnresolvedPayment[] }>; again: () => void } {
  return useLive(me && can(roleOf(me), "payment.resolve") ? "/payments" : null, SLOW);
}

/** How many there are, for the page a day starts on. A hospital that takes no mobile money has no such list. */
export function usePaymentsWaiting(me: Me | null): number {
  const { live } = usePayments(me);
  return live.status === "ready" ? (live.data?.payments?.length ?? 0) : 0;
}
