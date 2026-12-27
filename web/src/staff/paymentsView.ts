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

export const WAYS = ["CASH", "MOBILE_MONEY"] as const;
export type Way = (typeof WAYS)[number];

/** One payment that came, by either way (ADR 0036). */
export interface Taken {
  paymentId: string;
  method: Way;
  /** Undone and given back stay on the list, and out of the totals. */
  standing: "TAKEN" | "PAID_AGAIN" | "UNDONE" | "GIVEN_BACK";
  amountMinor: number;
  currency: string;
  takenAt: string;
  /** Who took the cash. A mobile payment has nobody. */
  takenBy: string | null;
  payerPhone: string | null;
  undoneAt: string | null;
  undoneBy: string | null;
  undoneReason: string | null;
  visit: {
    appointmentId: string;
    reference: string | null;
    startAt: string | null;
    clinicId: string | null;
    patientProfileId: string;
  };
  patient: { givenName: string | null; familyName: string | null };
}

export interface Takings {
  from: string;
  to: string;
  clinicId: string | null;
  payments: Taken[];
  /** The server's sums, so every screen and file says the same. */
  totals: { method: Way; currency: string; count: number; amountMinor: number }[];
}

export const takenPath = (from: string, to: string, unit: string | null) =>
  `/payments/taken?${new URLSearchParams({ from, to, ...(unit ? { clinic: unit } : {}) }).toString()}`;

export const moneyIn = (amount: number, currency: string, lng: string) =>
  `${new Intl.NumberFormat(lng.startsWith("fr") ? "fr-FR" : "en-GB").format(amount)}\u00a0${currency}`;

/** What came in one currency, by one way or by both. */
export function sumOf({ totals }: Pick<Takings, "totals">, currency: string, way?: Way) {
  const of = totals.filter((s) => s.currency === currency && (!way || s.method === way));
  return { count: of.reduce((n, s) => n + s.count, 0), amountMinor: of.reduce((n, s) => n + s.amountMinor, 0) };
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
