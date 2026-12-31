/**
 * Signing in, for patients (FR-ACC-01, FR-ACC-02).
 *
 * The button is never greyed out: pressed too early, it points at what is
 * missing. It becomes a check mark as soon as the password is accepted, while
 * the account is still being read.
 */

import { signIn, signInWithRedirect } from "aws-amplify/auth";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { configureFor, setPatientPersistence } from "../auth/config";
import { pastEarlier } from "../auth/earlier";
import { errorName, messageFor } from "../auth/errors";
import { joining } from "../auth/joining";
import { returnTo } from "../auth/returnTo";
import { useSession } from "../auth/session";
import { Checkbox, Divider, Field, Notice } from "../components/controls";
import { EntryPage, GoButton, GoogleButton } from "../components/EntryPage";
import { isEmail } from "../components/fieldRules";
import { useTouched } from "../components/useTouched";
import { TENANT } from "../tenant";

export function PatientSignIn() {
  const { t } = useTranslation("signIn");
  const hospital = { hospital: TENANT.name };
  const navigate = useNavigate();
  const { state } = useLocation();
  const { state: session, refresh } = useSession();
  /** From a page that sent them here, such as a password reset. */
  const { notice, email: known = "" } = (state ?? {}) as { notice?: string; email?: string };
  const [email, setEmail] = useState(known);
  const [password, setPassword] = useState("");
  const [keep, setKeep] = useState(true);
  const [phase, setPhase] = useState<"idle" | "password" | "accepted" | "google">("idle");
  // Why they are here, when it was not their doing: the account could not be
  // read, or their access ended while a page was open.
  const [error, setError] = useState<string | null>(() => (session?.status === "unresolved" ? session.message : null));
  const ended = session?.status === "signed-out" && session.why === "ended";
  const { form, said, leaving, refuse } = useTouched<"email" | "password">();
  const sending = useRef(false);

  useEffect(() => configureFor("patient"), []);

  const wrong = {
    email: !email.trim() ? t("missing.email") : isEmail(email) ? null : t("missing.emailWrong"),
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
    if (wrong.email || wrong.password) {
      refuse((["email", "password"] as const).filter((name) => wrong[name]));
      return;
    }
    sending.current = true;
    setPhase("password");
    setPatientPersistence(keep);
    // Read before the session is: a signed-in screen forgets it on opening.
    const going = returnTo.path("patient");
    const verify = () => navigate("/verify-email", { state: { email: email.trim(), earlier: true } });
    try {
      const result = await pastEarlier(() => signIn({ username: email.trim(), password }));
      if (result.nextStep.signInStep === "CONFIRM_SIGN_UP") return verify();
      if (!result.isSignedIn) return fail(t("unsupported", hospital));
      setPhase("accepted");
      navigator.vibrate?.(12);
      const next = await refresh("patient");
      if (next.status === "signed-in") navigate(going, { replace: true });
      else if (next.status !== "unreachable") fail(next.status === "unresolved" ? next.message : t("incomplete"));
    } catch (caught) {
      if (errorName(caught) === "UserNotConfirmedException") return verify();
      fail(messageFor(caught));
    } finally {
      sending.current = false;
    }
  }

  async function withGoogle() {
    setError(null);
    setPhase("google");
    setPatientPersistence(keep);
    try {
      await pastEarlier(() => signInWithRedirect({ provider: "Google" }));
    } catch (caught) {
      fail(messageFor(caught));
    }
  }

  const busy = phase !== "idle";
  return (
    <EntryPage title={t("title")} lede={t("lede")} link={{ to: "/staff/sign-in", text: t("staff") }} help={t("help", hospital)}>
      <form ref={form} className="people-form entry-form" onSubmit={submit} noValidate>
        {ended && !error && <Notice>{t("ended")}</Notice>}
        {notice && !error && <Notice tone="success">{notice}</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <div {...leaving("email")}>
          <Field
            label={t("email")}
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder=" "
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            error={said("email", wrong.email)}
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
          <Checkbox checked={keep} onChange={setKeep}>
            {t("keep")}
          </Checkbox>
          <Link className="entry-link" to="/reset-password" state={{ email }}>
            {t("forgot")}
          </Link>
        </div>
        <div className="entry-dock">
          <GoButton
            phase={phase === "password" ? "working" : phase === "accepted" ? "done" : "idle"}
            going={t("going")}
            done={t("done")}
            disabled={busy}
          >
            {t("go")}
          </GoButton>
          <Divider>{t("or")}</Divider>
          <GoogleButton busy={phase === "google"} disabled={busy} onClick={withGoogle} />
          <p className="entry-new">
            {t("new")}{" "}
            <Link className="entry-link" to={joining.path()}>
              {t("create")}
            </Link>
          </p>
        </div>
      </form>
    </EntryPage>
  );
}
