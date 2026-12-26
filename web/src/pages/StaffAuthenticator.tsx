/**
 * The code an administrator's authenticator shows, asked for at every sign-in
 * once one is set up (FR-ACC-11). Setting one up is StaffAuthenticatorSetup.
 */

import { confirmSignIn } from "aws-amplify/auth";
import { type FormEvent, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate } from "react-router-dom";

import { errorName, messageFor } from "../auth/errors";
import { returnTo } from "../auth/returnTo";
import { forgetLandings, useSession } from "../auth/session";
import { CodeInput, isComplete } from "../components/CodeInput";
import { Notice } from "../components/controls";
import { EntryPage, GoButton } from "../components/EntryPage";
import { useTouched } from "../components/useTouched";
import type { StaffSignInState } from "./StaffSignIn";

export function StaffAuthenticatorCode() {
  const { t } = useTranslation("signIn");
  const navigate = useNavigate();
  const { state } = useLocation();
  const { refresh } = useSession();
  const email = (state as { email?: string } | null)?.email;
  const [code, setCode] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const { form, refuse } = useTouched<never>();

  // Cognito's half-finished sign-in lives only in this tab's memory, so a
  // reload has nothing to continue: start again from the password.
  if (!email) return <Navigate to="/staff/sign-in" replace />;

  const signInAgain = (why: StaffSignInState) => navigate("/staff/sign-in", { replace: true, state: { email, ...why } });

  function fail(message: string) {
    setError(message);
    setPhase("idle");
    refuse([]);
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (phase !== "idle") return;
    setError(null);
    if (!isComplete(code)) return fail(t("signUp:verify.incomplete"));
    setPhase("working");
    try {
      const result = await confirmSignIn({ challengeResponse: code });
      if (!result.isSignedIn) return signInAgain({ late: true });
      setPhase("done");
      navigator.vibrate?.(12);
      // Read before the session is: a signed-in screen forgets it on opening.
      const going = returnTo.path("staff");
      const next = await refresh("staff");
      forgetLandings();
      navigate(next.status === "signed-in" ? going : "/staff/sign-in", { replace: true });
    } catch (caught) {
      // The few minutes Cognito gives are up.
      if (errorName(caught) === "NotAuthorizedException") return signInAgain({ late: true });
      setCode("");
      fail(messageFor(caught, "authenticator"));
    }
  }

  return (
    <EntryPage
      staff
      title={t("console.code.title")}
      lede={<Trans t={t} i18nKey="console.code.lede" values={{ account: email }} components={{ b: <strong /> }} />}
      help={t("console.code.help")}
    >
      <form ref={form} className="people-form entry-form" onSubmit={verify} noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        <CodeInput value={code} onChange={setCode} label={t("console.code.label")} invalid={Boolean(error)} />
        <div className="entry-aux">
          <button type="button" className="entry-link" onClick={() => signInAgain({})}>
            {t("reset.changeStaff")}
          </button>
        </div>
        <div className="entry-dock">
          <GoButton phase={phase} going={t("signUp:verify.going")} done={t("done")}>
            {t("go")}
          </GoButton>
        </div>
      </form>
    </EntryPage>
  );
}
