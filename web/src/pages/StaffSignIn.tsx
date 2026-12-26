/**
 * Signing in, for staff (FR-ACC-03, FR-ACC-04), through the staff app client,
 * which offers no Google and no self sign-up.
 *
 * A new account holds a temporary password, and Cognito answers the first
 * sign-in with a forced change. The temporary password is kept in memory for
 * the next screen, which must refuse it as the new one (ADR 0018).
 *
 * Trusting the device (FR-ACC-10) lets the session outlive the tab for 12
 * hours. Administrators are refused it once signed in, and the page says so
 * to whoever ticks it.
 */

import { signIn, signOut } from "aws-amplify/auth";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { configureFor, setStaffTrust, TRUST_HOURS } from "../auth/config";
import { pastEarlier } from "../auth/earlier";
import { messageFor } from "../auth/errors";
import { isMobile, staffSignInName } from "../auth/phone";
import { returnTo } from "../auth/returnTo";
import { firstSignIn, forgetLandings, useSession } from "../auth/session";
import { Checkbox, Field, Notice } from "../components/controls";
import { EntryPage, GoButton } from "../components/EntryPage";
import { isEmail } from "../components/fieldRules";
import { useTouched } from "../components/useTouched";

/** What another page says when it sends somebody here. */
export interface StaffSignInState {
  notice?: string;
  email?: string;
  /** Cognito gives a few minutes to finish a sign-in; they ran out. */
  late?: boolean;
}

export function StaffSignIn() {
  const { t } = useTranslation("signIn");
  const navigate = useNavigate();
  const { state } = useLocation();
  const { state: session, refresh } = useSession();
  const { notice, late, email: known = "" } = (state ?? {}) as StaffSignInState;
  const [typed, setTyped] = useState(known);
  const [password, setPassword] = useState("");
  const [trust, setTrust] = useState(false);
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(() => (session?.status === "unresolved" ? session.message : null));
  const ended = session?.status === "signed-out" && session.why === "ended";
  const { form, said, leaving, refuse } = useTouched<"name" | "password">();
  const sending = useRef(false);

  useEffect(() => configureFor("staff"), []);

  const username = staffSignInName(typed);
  const wrong = {
    name: !username ? t("reset.missing.staff") : isEmail(username) || isMobile(username) ? null : t("reset.missing.staffWrong"),
    password: password ? null : t("missing.password"),
  };

  function fail(message: string) {
    setError(message);
    setPhase("idle");
    refuse([]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    setError(null);
    if (wrong.name || wrong.password) {
      refuse((["name", "password"] as const).filter((field) => wrong[field]));
      return;
    }
    sending.current = true;
    setPhase("working");
    // Read before the session is: a signed-in screen forgets it on opening.
    const going = returnTo.path("staff");
    try {
      setStaffTrust(trust);
      const result = await pastEarlier(() => signIn({ username, password }));
      if (result.nextStep.signInStep === "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED") {
        firstSignIn.hold(username, password);
        navigate("/staff/first-sign-in");
        return;
      }
      if (result.nextStep.signInStep === "CONFIRM_SIGN_IN_WITH_TOTP_CODE") {
        // An administrator with an authenticator (FR-ACC-11).
        navigate("/staff/authenticator", { state: { email: username } });
        return;
      }
      if (!result.isSignedIn) return fail(t("console.unsupported"));
      const next = await refresh("staff");
      if (next.status === "signed-in" && next.me.staffId) {
        setPhase("done");
        navigator.vibrate?.(12);
        forgetLandings();
        navigate(going, { replace: true });
      } else if (next.status === "signed-in") {
        // A patient account signed in through the staff client: it has no
        // console, and must not keep a staff-client session.
        await signOut();
        await refresh("staff");
        fail(t("console.patient"));
      } else if (next.status !== "unreachable") {
        fail(next.status === "unresolved" ? next.message : t("incomplete"));
      }
    } catch (caught) {
      fail(messageFor(caught, "staff"));
    } finally {
      sending.current = false;
    }
  }

  return (
    <EntryPage
      staff
      title={t("staff")}
      lede={t("console.lede")}
      link={{ to: "/sign-in", text: t("console.patients") }}
      help={t("console.help")}
    >
      <form ref={form} className="people-form entry-form" onSubmit={submit} noValidate>
        {ended && !error && <Notice>{t("ended")}</Notice>}
        {late && !error && <Notice>{t("console.late")}</Notice>}
        {notice && !error && <Notice tone="success">{notice}</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <div {...leaving("name")}>
          <Field
            label={t("reset.staffName")}
            inputMode="email"
            autoCapitalize="none"
            autoComplete="username"
            placeholder=" "
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            error={said("name", wrong.name)}
            required
          />
        </div>
        <div {...leaving("password")}>
          <Field
            label={t("password")}
            type="password"
            autoComplete="current-password"
            placeholder=" "
            revealable
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            error={said("password", wrong.password)}
            required
          />
        </div>
        <div className="entry-aux">
          <Checkbox checked={trust} onChange={setTrust}>
            {t("console.trust", { hours: TRUST_HOURS })}
          </Checkbox>
          <Link className="entry-link" to="/staff/reset-password" state={{ email: typed }}>
            {t("forgot")}
          </Link>
        </div>
        {trust && (
          <p className="entry-note" role="status">
            {t("console.trustNote")}
          </p>
        )}
        <div className="entry-dock">
          <GoButton phase={phase} going={t("going")} done={t("done")}>
            {t("go")}
          </GoButton>
        </div>
      </form>
    </EntryPage>
  );
}
