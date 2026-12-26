/**
 * A closed visit's fee ledger entry (FR-MSR-05, FR-MSR-07): the band's amount
 * on the day, the outcome and what it entitles the patient to. A record only:
 * nothing is charged or paid through Atria before Phase 3. Rendered as rows
 * of a facts list, so it sits in whichever list the visit page already has.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";

interface Entry {
  practice: string | null;
  amountMinor: number | null;
  currency: string | null;
  outcome: string;
  entitlement: "FULL" | "PARTIAL" | "NONE";
}

const OUTCOMES = ["ATTENDED", "CANCELLED_IN_WINDOW", "CANCELLED_LATE", "LEFT_UNSEEN", "NO_SHOW", "CLINIC_CANCELLED"];

const CLOSED = ["COMPLETED", "AWAITING_FEEDBACK", "NO_SHOW", "PATIENT_CANCELLED", "CLINIC_CANCELLED"];

export function FeeRecord({ appointmentId, state }: { appointmentId: string; state: string }) {
  const { t } = useTranslation("visitPage");
  const [entry, setEntry] = useState<Entry | null>(null);
  const closed = CLOSED.includes(state);
  useEffect(() => {
    if (!closed) return;
    let live = true;
    api<{ ledger?: Entry | null }>(`/appointments/${appointmentId}`)
      .then((found) => live && setEntry(found.ledger ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [appointmentId, closed]);
  if (!entry) return null;
  return (
    <>
      <div>
        <dt>{t("fee.record")}</dt>
        <dd>
          {entry.amountMinor != null
            ? `${new Intl.NumberFormat("en-GB").format(entry.amountMinor)} ${entry.currency ?? "XAF"}`
            : t("fee.noBand")}
          {entry.practice ? `, ${entry.practice.toLowerCase()}` : ""}
        </dd>
      </div>
      <div>
        <dt>{t("fee.refund")}</dt>
        <dd>
          {/* The entitlement said as the refund it is: "Entitlement: Full" read as nothing to a patient (FR-MSR-06). */}
          {t("fee.basis", {
            refund: t(`fee.${entry.entitlement}`),
            outcome: OUTCOMES.includes(entry.outcome) ? t(`fee.${entry.outcome}`) : entry.outcome,
          })}
        </dd>
      </div>
    </>
  );
}
