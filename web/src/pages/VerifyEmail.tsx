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

import { configureFor } from "../auth/config";
import { errorName, messageFor } from "../auth/errors";
import { returnTo } from "../auth/returnTo";
import { useSession } from "../auth/session";
import { CodeInput, isComplete } from "../components/CodeInput";
import { Notice } from "../components/controls";
import { EntryPage, GoButton } from "../components/EntryPage";
import { useTouched } from "../components/useTouched";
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
  const navigate = useNavigate();
  const { state } = useLocation();
  const { refresh } = useSession();
  /** `earlier`: an account from another day. `resent`: a new code is already on its way. */
  const { email = "", earlier = false, resent = false } = (state ?? {}) as { email?: string; earlier?: boolean; resent?: boolean };
  const [code, setCode] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(resent);
  const [left, restart] = useCountdown(earlier && !resent ? 0 : RESEND_AFTER);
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
    const going = returnTo.path("patient");
    let signsIn = false;
    try {
      const result = await confirmSignUp({ username: email, confirmationCode: code });
      signsIn = result.nextStep.signUpStep === "COMPLETE_AUTO_SIGN_IN";
    } catch (caught) {
      // Confirmed already: the reply to the first try was lost on the way.
      const confirmed = errorName(caught) === "NotAuthorizedException" && /confirmed/i.test((caught as Error).message);
      if (!confirmed) {
        sending.current = false;
        return fail(messageFor(caught));
      }
    }
    draft.clear();
    setPhase("done");
    navigator.vibrate?.(12);
    // The code has done its work: whatever fails from here, they can sign in.
    try {
      if (signsIn) {
        await autoSignIn();
        if ((await refresh("patient")).status === "signed-in") {
          navigate(going, { replace: true });
          return;
        }
      }
    } catch {
      // Signing in for them did not work, so they do it themselves.
    }
    navigate("/sign-in", { replace: true, state: { notice: t(earlier ? "verify.confirmedEarlier" : "verify.confirmed") } });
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
