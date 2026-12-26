/**
 * A staff member's first sign-in (FR-ACC-04, FR-ACC-05): their own password in
 * place of the temporary one.
 *
 * Cognito forces the change. On its current plan it does not refuse the
 * temporary password as the new one, so this screen does (ADR 0018): the rule
 * is in the list, and nothing is sent until it holds.
 */

import { confirmSignIn } from "aws-amplify/auth";
import { type FormEvent, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Navigate, useNavigate } from "react-router-dom";

import { errorName, messageFor } from "../auth/errors";
import { returnTo } from "../auth/returnTo";
import { firstSignIn, forgetLandings, useSession } from "../auth/session";
import { Notice } from "../components/controls";
import { EntryPage, GoButton } from "../components/EntryPage";
import { PasswordFields, type PasswordName, usePasswordFaults } from "../components/PasswordFields";
import { useTouched } from "../components/useTouched";
import type { StaffSignInState } from "./StaffSignIn";

export function StaffFirstSignIn() {
  const { t } = useTranslation("signIn");
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [pending] = useState(() => firstSignIn.peek());
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const fields = useTouched<PasswordName>();
  const faults = usePasswordFaults(password, confirm, pending?.password);

  // A reload loses the temporary password and Cognito's session with it, so
  // there is nothing to continue: start again from sign-in.
  if (!pending) return <Navigate to="/staff/sign-in" replace />;
  const { email } = pending;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (phase !== "idle") return;
    setError(null);
    if (faults.password || faults.confirm) {
      fields.refuse((["password", "confirm"] as const).filter((name) => faults[name]));
      return;
    }
    setPhase("working");
    const signInAgain = (state: StaffSignInState) => navigate("/staff/sign-in", { replace: true, state: { email, ...state } });
    try {
      const result = await confirmSignIn({ challengeResponse: password });
      firstSignIn.clear();
      if (!result.isSignedIn) return signInAgain({ notice: t("console.first.saved") });
      setPhase("done");
      navigator.vibrate?.(12);
      // Read before the session is: a signed-in screen forgets it on opening.
      const going = returnTo.path("staff");
      const next = await refresh("staff");
      forgetLandings();
      navigate(next.status === "signed-in" ? going : "/staff/sign-in", { replace: true });
    } catch (caught) {
      // The few minutes Cognito gives are up; the temporary password still works.
      if (errorName(caught) === "NotAuthorizedException") return signInAgain({ late: true });
      setError(messageFor(caught));
      setPhase("idle");
      fields.refuse([]);
    }
  }

  return (
    <EntryPage
      staff
      title={t("console.first.title")}
      lede={<Trans t={t} i18nKey="console.first.lede" values={{ account: email }} components={{ b: <strong /> }} />}
      link={{ to: "/staff/sign-in", text: t("go") }}
      help={t("console.first.help")}
    >
      <form ref={fields.form} className="people-form entry-form" onSubmit={save} noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        <PasswordFields
          username={email}
          label={t("reset.password.label")}
          password={password}
          confirm={confirm}
          temporary={pending.password}
          onPassword={setPassword}
          onConfirm={setConfirm}
          wrong={faults}
          fields={fields}
        />
        <div className="entry-dock">
          <GoButton phase={phase} going={t("reset.saving")} done={t("done")}>
            {t("console.first.go")}
          </GoButton>
        </div>
      </form>
    </EntryPage>
  );
}
