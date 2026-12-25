/**
 * Signing in, for patients (FR-ACC-01, FR-ACC-02).
 *
 * The form is the page. A laptop shows the landing page's photograph beside
 * it, an upright tablet shows it above, and a phone leaves it out and keeps
 * the actions at the foot of the screen, under the thumb.
 *
 * The button is never greyed out: pressed too early, it points at what is
 * missing. It becomes a check mark as soon as the password is accepted, while
 * the account is still being read.
 */

import { signIn, signInWithRedirect } from "aws-amplify/auth";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";

import doctorPhone from "../assets/doctor-phone.webp";
import google from "../assets/google.svg";
import { configureFor, setPatientPersistence } from "../auth/config";
import { errorName, messageFor } from "../auth/errors";
import { useSession } from "../auth/session";
import { Checkbox, Divider, Field, Notice, RippleButton } from "../components/controls";
import { CheckMark, Pulse } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { useTouched } from "../components/useTouched";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { remember } from "../motion/memory";
import { TENANT } from "../tenant";

const HOSPITAL = { hospital: TENANT.name };
/** Something, an at sign, and a name with a dot in it; Cognito has the last word. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function PatientSignIn() {
  const { t } = useTranslation("signIn");
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const { refresh } = useSession();
  const notice = (state as { notice?: string } | null)?.notice;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [keep, setKeep] = useState(true);
  const [phase, setPhase] = useState<"idle" | "password" | "accepted" | "google">("idle");
  const [error, setError] = useState<string | null>(null);
  const { form, said, leaving, refuse } = useTouched<"email" | "password">();
  const sending = useRef(false);

  useEffect(() => configureFor("patient"), []);
  // Create account slides its pill and its content from here (motion/memory.ts).
  useEffect(() => {
    remember.screen(pathname, "sign-in");
    remember.tab(0);
  }, [pathname]);

  const wrong = {
    email: !email.trim() ? t("missing.email") : EMAIL.test(email.trim()) ? null : t("missing.emailWrong"),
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
    const verify = () => navigate("/verify-email", { state: { email: email.trim() } });
    try {
      const result = await signIn({ username: email.trim(), password });
      if (result.nextStep.signInStep === "CONFIRM_SIGN_UP") return verify();
      if (!result.isSignedIn) return fail(t("unsupported", HOSPITAL));
      setPhase("accepted");
      navigator.vibrate?.(12);
      const next = await refresh("patient");
      if (next.status === "signed-in") navigate("/home", { replace: true });
      else fail(next.status === "unresolved" ? next.message : t("incomplete"));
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
      await signInWithRedirect({ provider: "Google" });
    } catch (caught) {
      fail(messageFor(caught));
    }
  }

  const busy = phase !== "idle";
  return (
    <div className="entry">
      <aside className="entry-photo" aria-hidden="true">
        <img src={doctorPhone} width="1600" height="1067" alt="" />
        <p className="entry-pitch">{t("pitch")}</p>
        <p className="entry-pitch-sub">{t("pitchSub")}</p>
      </aside>

      <div className="entry-side">
        <header className="entry-bar">
          <Link className="entry-logo" to="/" aria-label={t("home")}>
            <span className="entry-mark">
              <Pulse size={22} />
            </span>
            ATRIA
          </Link>
          <Link className="entry-staff" to="/staff/sign-in">
            {t("staff")}
          </Link>
          <LanguageSwitcher className="entry-language" />
        </header>

        <main className="entry-main">
          <h1>{t("title")}</h1>
          <p className="entry-lede">{t("lede")}</p>
          <form ref={form} className="people-form entry-form" onSubmit={submit} noValidate>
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
              <RippleButton
                type="submit"
                className={`entry-go${phase === "password" || phase === "accepted" ? " entry-go-round" : ""}`}
                disabled={busy}
                aria-busy={phase === "password" || undefined}
                aria-label={phase === "accepted" ? t("done") : phase === "password" ? t("going") : undefined}
              >
                {phase === "accepted" ? (
                  <span className="entry-done">
                    <CheckMark size={26} />
                  </span>
                ) : phase === "password" ? (
                  <LoadingIndicator size={26} label={t("going")} />
                ) : (
                  t("go")
                )}
              </RippleButton>
              <Divider>{t("or")}</Divider>
              <RippleButton className="entry-google" disabled={busy} aria-busy={phase === "google" || undefined} onClick={withGoogle}>
                {phase === "google" ? (
                  <LoadingIndicator size={20} label={t("going")} />
                ) : (
                  <img src={google} width="20" height="20" alt="" />
                )}
                {t("google")}
              </RippleButton>
              <p className="entry-new">
                {t("new")}{" "}
                <Link className="entry-link" to="/create-account">
                  {t("create")}
                </Link>
              </p>
            </div>
          </form>
        </main>
        <p className="entry-help">{t("help", HOSPITAL)}</p>
      </div>
    </div>
  );
}
