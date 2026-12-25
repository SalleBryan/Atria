/**
 * Confirming the email (FR-ACC-01): the six-digit code Cognito sends after
 * sign-up. Confirming it fires the post-confirmation trigger, which writes the
 * person and the patient profile.
 *
 * Straight after sign-up the patient is signed in as soon as the code is
 * accepted. Arriving from the sign-in page with an unconfirmed account, there
 * is no sign-up session to continue, so they sign in again; their code may be
 * days old, so a new one can be asked for at once.
 */

import { autoSignIn, confirmSignUp, resendSignUpCode } from "aws-amplify/auth";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";

import { api } from "../api/client";
import { configureFor } from "../auth/config";
import { messageFor } from "../auth/errors";
import { useSession } from "../auth/session";
import { CodeInput, isComplete } from "../components/CodeInput";
import { Notice } from "../components/controls";
import { EntryPage, GoButton } from "../components/EntryPage";
import { useTouched } from "../components/useTouched";
import { useLanguage } from "../i18n/LanguageProvider";
import { draft } from "./signUpDraft";

const RESEND_AFTER = 60;

function useCountdown(from: number) {
  const [left, setLeft] = useState(from);
  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);
  return [left, () => setLeft(RESEND_AFTER)] as const;
}

export function VerifyEmail() {
  const { t } = useTranslation("signUp");
  const { language } = useLanguage();
  const navigate = useNavigate();
  const { state } = useLocation();
  const { refresh } = useSession();
  const { email = "", earlier = false } = (state ?? {}) as { email?: string; earlier?: boolean };
  const [code, setCode] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [left, restart] = useCountdown(earlier ? 0 : RESEND_AFTER);
  const { form, refuse } = useTouched<"code">();
  const sending = useRef(false);

  useEffect(() => configureFor("patient"), []);

  if (!email) return <Navigate to="/sign-in" replace />;

  function fail(message: string) {
    setError(message);
    setPhase("idle");
    setCode("");
    refuse([]);
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    setError(null);
    setSent(false);
    if (!isComplete(code)) {
      setError(t("verify.incomplete"));
      refuse([]);
      return;
    }
    sending.current = true;
    setPhase("working");
    try {
      const result = await confirmSignUp({ username: email, confirmationCode: code });
      draft.clear();
      setPhase("done");
      navigator.vibrate?.(12);
      if (result.nextStep.signUpStep === "COMPLETE_AUTO_SIGN_IN") {
        await autoSignIn();
        // Their texts and emails come in the language they signed up in.
        await api("/me", { method: "PATCH", json: { preferredLanguage: language } }).catch(() => undefined);
        const next = await refresh("patient");
        if (next.status === "signed-in") {
          navigate("/home", { replace: true });
          return;
        }
      }
      navigate("/sign-in", { replace: true, state: { notice: t("verify.confirmed") } });
    } catch (caught) {
      fail(messageFor(caught));
    } finally {
      sending.current = false;
    }
  }

  async function resend() {
    setError(null);
    setSent(false);
    try {
      await resendSignUpCode({ username: email });
      setSent(true);
      restart();
    } catch (caught) {
      setError(messageFor(caught));
    }
  }

  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <EntryPage
      title={t("verify.title")}
      lede={<Trans t={t} i18nKey={earlier ? "verify.ledeEarlier" : "verify.lede"} values={{ email }} components={{ b: <strong /> }} />}
      link={{ to: "/sign-in", text: t("signIn") }}
      help={t("verify.help")}
    >
      <form ref={form} className="people-form entry-form" onSubmit={verify} noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        {sent && <Notice tone="success">{t("verify.sent")}</Notice>}
        <CodeInput value={code} onChange={setCode} label={t("verify.code")} invalid={Boolean(error)} />
        <div className="entry-aux">
          <button type="button" className="entry-link" disabled={left > 0} onClick={() => void resend()}>
            {left > 0 ? t("verify.resendIn", { time }) : t("verify.resend")}
          </button>
          <Link className="entry-link" to="/create-account" state={{ step: 1, again: true }}>
            {t("verify.change")}
          </Link>
        </div>
        <div className="entry-dock">
          <GoButton phase={phase} going={t("verify.going")} done={t("verify.done")}>
            {t("verify.go")}
          </GoButton>
        </div>
      </form>
    </EntryPage>
  );
}
