/**
 * Confirming a mobile number with a code texted to it (FR-ACC-15, ADR 0043):
 * the number on the account, or a new one that replaces it once the code comes
 * back. Nothing is texted until the person asks, since each text costs money.
 */

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiError } from "../api/client";
import { messageFor } from "../auth/errors";
import { maskedPhone } from "../auth/phone";
import { useSession } from "../auth/session";
import { CodeInput, isComplete } from "./CodeInput";
import { ChangeButton } from "./AccountPage";
import { Notice } from "./controls";
import { Phone } from "./icons";
import { Go, Sheet } from "./Sheet";
import { useCountdown } from "./useCountdown";

const RULES = [
  "CODE_JUST_SENT",
  "TOO_MANY_FOR_NUMBER",
  "TOO_MANY_TODAY",
  "CODE_WRONG",
  "CODE_OVER",
  "CONFIRMED",
  "NOT_REACHABLE",
  "CODES_OFF",
] as const;

interface Detail {
  rule?: string;
  left?: number | null;
  nextAt?: string;
}

const secondsTo = (instant: string | undefined) => (instant ? Math.max(0, Math.ceil((Date.parse(instant) - Date.now()) / 1000)) : 0);

export function ConfirmPhone({
  number,
  isNew = false,
  audience,
  onDone,
  onClose,
}: {
  number: string;
  /** It takes the place of the number on the account. */
  isNew?: boolean;
  audience: "patient" | "staff";
  onDone: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("account");
  const { refresh } = useSession();
  const [asked, setAsked] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const { left, time, restart } = useCountdown(0);

  const reason = (caught: unknown): string => {
    const detail = caught instanceof ApiError ? (caught.detail as Detail | undefined) : undefined;
    const rule = RULES.find((known) => known === detail?.rule);
    if (!rule) return messageFor(caught);
    if (rule === "CODE_WRONG" && detail?.left != null) return t("confirm.refused.CODE_WRONG", { count: detail.left });
    return t(rule === "CODE_WRONG" ? "confirm.incomplete" : `confirm.refused.${rule}`);
  };

  async function send() {
    setBusy(true);
    setFailure(null);
    setWrong(false);
    try {
      const sent = await api<{ nextAt: string }>("/me/phone/code", { method: "POST", json: isNew ? { phoneE164: number } : {} });
      setAsked(true);
      setCode("");
      restart(secondsTo(sent.nextAt));
    } catch (caught) {
      const detail = caught instanceof ApiError ? (caught.detail as Detail | undefined) : undefined;
      // One is on its way already, perhaps asked for before this was closed.
      if (detail?.rule === "CODE_JUST_SENT") {
        setAsked(true);
        restart(secondsTo(detail.nextAt));
      }
      setFailure(reason(caught));
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!isComplete(code)) {
      setWrong(true);
      setFailure(t("confirm.incomplete"));
      navigator.vibrate?.([30, 40, 30]);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      await api("/me/phone/verify", { method: "POST", json: { code } });
      navigator.vibrate?.(20);
      await refresh(audience);
      onDone();
    } catch (caught) {
      // Only a refused code is typed again; a lost connection keeps it.
      if (caught instanceof ApiError && caught.detail) setCode("");
      setWrong(true);
      setFailure(reason(caught));
      navigator.vibrate?.([30, 40, 30]);
      setBusy(false);
    }
  }

  const shown = maskedPhone(number);
  return (
    <Sheet
      icon={Phone}
      title={t(isNew ? "confirm.titleNew" : "confirm.title")}
      lede={t(asked ? "confirm.sent" : isNew ? "confirm.ledeNew" : "confirm.lede", { phone: shown })}
      held={busy}
      onClose={onClose}
      foot={
        asked ? (
          <>
            <ChangeButton disabled={left > 0 || busy} onClick={() => void send()}>
              {left > 0 ? t("confirm.againIn", { time }) : t("confirm.again")}
            </ChangeButton>
            <Go form="confirm-phone" text={t("confirm.do")} busyText={t("confirm.doing")} busy={busy} />
          </>
        ) : (
          <Go text={t("confirm.send")} busyText={t("confirm.sending")} busy={busy} onClick={() => void send()} />
        )
      }
    >
      {asked ? (
        <form id="confirm-phone" className="people-form" noValidate onSubmit={(event) => void verify(event)}>
          <CodeInput
            label={t("confirm.code")}
            value={code}
            invalid={wrong}
            onChange={(next) => {
              setCode(next);
              setWrong(false);
              setFailure(null);
            }}
          />
          {failure && <Notice tone="error">{failure}</Notice>}
        </form>
      ) : (
        failure && <Notice tone="error">{failure}</Notice>
      )}
    </Sheet>
  );
}
