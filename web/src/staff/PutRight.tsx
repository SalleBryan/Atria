/**
 * Putting right what the desk recorded (ADR 0033): an arrival or a missed
 * visit taken back the same day, with a reason, and a patient who was here
 * and left before anyone saw them. The queue and the visit page both use it.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import type { DeskFee } from "../components/SandboxPayment";
import { lost, readBack, staffFailure } from "../components/refusals";
import { type Appointment, clock } from "../patient/data";
import { today } from "./data";
import { AskSheet } from "./QueueSheets";

export type Fix = "arrival" | "missed" | "left";

/** What can still be taken back about this visit, today; `may` is what the reader's role records. */
export function undoOf(visit: Pick<Appointment, "state" | "startAt">, may: { checkIn: boolean; noShow: boolean }): Fix | null {
  if (clock.isoDate(visit.startAt) !== today()) return null;
  if (visit.state === "ARRIVED") return may.checkIn ? "arrival" : null;
  return visit.state === "NO_SHOW" && may.noShow ? "missed" : null;
}

/** Cash for a visit's fee: taking it, after it is counted, or taking back what was recorded by mistake (ADR 0036). */
export function CashSheet({
  what,
  fee,
  name,
  onClose,
  onDone,
}: {
  what: "take" | "undo";
  fee: DeskFee;
  name: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation("visitPage");
  const [failure, setFailure] = useState<string | null>(null);
  const words = { name, amount: fee.amount };
  return (
    <AskSheet
      title={t(`cash.${what}.title`, words)}
      lede={t(`cash.${what}.lede`, words)}
      go={t(`cash.${what}.go`)}
      reason={what === "undo"}
      failure={failure}
      onClose={onClose}
      onGo={async (reason) => {
        setFailure(null);
        const wrong = await (what === "take" ? fee.takeCash() : fee.undoCash(reason));
        if (wrong) return setFailure(wrong);
        navigator.vibrate?.(12);
        onClose();
        onDone(t(`cash.${what}.said`, words));
      }}
    />
  );
}

export function PutRight({
  fix,
  visit,
  name,
  onClose,
  onDone,
}: {
  fix: Fix;
  visit: Pick<Appointment, "appointmentId" | "state">;
  name: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation("visitPage");
  const [failure, setFailure] = useState<string | null>(null);
  async function go(reason: string) {
    setFailure(null);
    const done = () => {
      navigator.vibrate?.(12);
      onClose();
      onDone(t(`putRight.${fix}.said`, { name }));
    };
    try {
      await api(`/appointments/${visit.appointmentId}/${fix === "left" ? "left" : "undo"}`, {
        method: "POST",
        ...(fix === "left" ? {} : { json: { reason } }),
      });
      done();
    } catch (caught) {
      if (lost(caught)) {
        // No answer came back: the visit itself says whether it was done.
        const now = await readBack(visit.appointmentId);
        if (now && now.state !== visit.state) return done();
      }
      setFailure(staffFailure(t, caught, t("failed")));
    }
  }
  return (
    <AskSheet
      title={t(`putRight.${fix}.title`, { name })}
      lede={t(`putRight.${fix}.lede`)}
      go={t(`putRight.${fix}.go`)}
      reason={fix !== "left"}
      failure={failure}
      onClose={onClose}
      onGo={go}
    />
  );
}
