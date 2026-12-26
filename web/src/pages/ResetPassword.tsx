/**
 * Resetting a forgotten password (FR-ACC-06), for patients and staff alike, in
 * three short steps: the account, the code sent to its email, the new password.
 *
 * Cognito takes the code and the new password together, so a wrong code is
 * known only at the end. It brings the person back to the code, and the
 * password they chose is kept: the right code then saves it at once.
 *
 * The pool hides whether an email has an account, so the first step moves on
 * whatever is entered. Saying "no such account" would tell anyone which
 * addresses are registered.
 *
 * As in CreateAccount, the step is in the history entry, so a phone's Back
 * goes to the step before, and what was typed is kept only in memory.
 */

import { confirmResetPassword, resendSignUpCode, resetPassword } from "aws-amplify/auth";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import { type Audience, configureFor } from "../auth/config";
import { errorName, messageFor } from "../auth/errors";
import { isMobile, staffSignInName } from "../auth/phone";
import { CodeInput, isComplete } from "../components/CodeInput";
import { Field, Notice } from "../components/controls";
import { EntryPage, GoButton } from "../components/EntryPage";
import { isEmail } from "../components/fieldRules";
import { PasswordFields, type PasswordName, usePasswordFaults } from "../components/PasswordFields";
import { useCountdown } from "../components/useCountdown";
import { useTouched } from "../components/useTouched";

const STEPS = ["account", "code", "password"] as const;
const CODE_REFUSED = ["CodeMismatchException", "ExpiredCodeException"];

/** Long enough to see the check mark, in milliseconds. */
const DONE_FOR = 600;

interface Place {
  email?: string;
  step?: number;
  /** Reached from the step before, so Back is the history's own. */
  pushed?: boolean;
}

/** A new code for a sign-up that was never finished; false when there is none to finish. */
const sentNewCode = (email: string) =>
  resendSignUpCode({ username: email }).then(
    () => true,
    () => false,
  );

export function ResetPassword({ audience = "patient" }: { audience?: Audience }) {
  const { t } = useTranslation("signIn");
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const place = (state ?? {}) as Place;
  const staff = audience === "staff";
  const signIn = staff ? "/staff/sign-in" : "/sign-in";

  const [typed, setTyped] = useState(place.email ?? "");
  /** The account the code was asked for. */
  const [asked, setAsked] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [codeWrong, setCodeWrong] = useState(false);
  const [sent, setSent] = useState(false);
  const { left, time, restart } = useCountdown(0);
  const fields = useTouched<"account" | PasswordName>();
  const { form, refuse } = fields;
  /** The answer to a save was lost, so the password may have changed already. */
  const unsure = useRef(false);

  useEffect(() => configureFor(audience), [audience]);

  // A colleague may sign in with their mobile; the code still goes to an email.
  const name = staff ? staffSignInName(typed) : typed.trim();
  const accountWrong = !name
    ? t(staff ? "reset.missing.staff" : "missing.email")
    : isEmail(name) || (staff && isMobile(name))
      ? null
      : t(staff ? "reset.missing.staffWrong" : "missing.emailWrong");
  const faults = usePasswordFaults(password, confirm);
  const chosen = !faults.password && !faults.confirm;

  // A reload forgets what was typed, so nobody stands on a step whose
  // earlier ones are empty.
  const open = asked === null || asked !== name ? 0 : isComplete(code) ? 2 : 1;
  const at = Math.min(place.step ?? 0, open);
  const step = STEPS[at]!;

  // Each new step starts in its first field.
  const shown = useRef(at);
  useEffect(() => {
    if (shown.current === at) return;
    shown.current = at;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"], input:not([tabindex="-1"])')?.focus();
  }, [at, form]);

  const go = (to: number, options: { replace: boolean }) =>
    void navigate(pathname, { replace: options.replace, state: { step: to, pushed: !options.replace } satisfies Place });

  function fail(message: string) {
    setError(message);
    setPhase("idle");
    refuse([]);
  }

  /** Asks for a code; false when it could not be sent, which is then said. */
  async function send(): Promise<boolean> {
    try {
      await resetPassword({ username: name });
      restart();
      return true;
    } catch (caught) {
      const unconfirmed = errorName(caught) === "InvalidParameterException";
      // Refused for an address that was never confirmed: that comes first, and
      // only the owner of the address can do it.
      if (!staff && unconfirmed && (await sentNewCode(name))) {
        navigate("/verify-email", { state: { email: name, earlier: true, resent: true } });
        return false;
      }
      // An account made without an email has nowhere to receive a code.
      fail(staff && unconfirmed ? t("reset.noEmail") : messageFor(caught));
      return false;
    }
  }

  async function save() {
    setPhase("working");
    try {
      await confirmResetPassword({ username: name, confirmationCode: code, newPassword: password });
    } catch (caught) {
      if (!CODE_REFUSED.includes(errorName(caught))) {
        unsure.current ||= errorName(caught) === "NetworkError";
        return fail(messageFor(caught));
      }
      // The code, not the password: back to it, with the password kept.
      setCode("");
      setCodeWrong(true);
      fail(unsure.current ? t("reset.unsure") : messageFor(caught));
      if (at !== 1) go(1, { replace: true });
      return;
    }
    setPhase("done");
    navigator.vibrate?.(12);
    await new Promise((shown) => window.setTimeout(shown, DONE_FOR));
    navigate(signIn, { replace: true, state: { notice: t("reset.changed"), email: typed.trim() } });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (phase !== "idle") return;
    setError(null);
    setSent(false);
    setCodeWrong(false);
    if (step === "account") {
      if (accountWrong) return refuse(["account"]);
      setPhase("working");
      if (!(await send())) return;
      setPhase("idle");
      setAsked(name);
      setCode("");
      unsure.current = false;
      return go(1, { replace: false });
    }
    if (step === "code") {
      if (!isComplete(code)) {
        setCodeWrong(true);
        return fail(t("signUp:verify.incomplete"));
      }
      return chosen ? save() : go(2, { replace: false });
    }
    if (!chosen) return refuse((["password", "confirm"] as const).filter((field) => faults[field]));
    return save();
  }

  async function resend() {
    setError(null);
    setCodeWrong(false);
    setSent(await send());
  }

  const back = () => {
    setError(null);
    setSent(false);
    setCodeWrong(false);
    if (place.pushed && place.step === at) void navigate(-1);
    else go(at - 1, { replace: true });
  };
  const saves = step === "password" || (step === "code" && chosen);
  const help = {
    account: t(staff ? "reset.account.helpStaff" : "reset.account.help"),
    code: t("signUp:verify.help"),
    password: undefined,
  }[step];

  return (
    <EntryPage
      staff={staff}
      title={t(`reset.${step}.title`)}
      lede={
        step === "code" ? (
          <Trans t={t} i18nKey="reset.code.lede" values={{ account: typed.trim() }} components={{ b: <strong /> }} />
        ) : (
          t(step === "account" && staff ? "reset.account.ledeStaff" : `reset.${step}.lede`)
        )
      }
      link={{ to: signIn, text: t("signUp:signIn") }}
      step={{ at, of: STEPS.length, onBack: at === 0 ? undefined : back }}
      help={help}
    >
      <form ref={form} className="people-form entry-form" onSubmit={submit} noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        {sent && <Notice tone="success">{t("signUp:verify.sent")}</Notice>}
        {step === "account" && (
          <div {...fields.leaving("account")}>
            <Field
              label={t(staff ? "reset.staffName" : "email")}
              type={staff ? "text" : "email"}
              inputMode="email"
              autoCapitalize="none"
              autoComplete="username"
              placeholder=" "
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              error={fields.said("account", accountWrong)}
              required
            />
          </div>
        )}
        {step === "code" && (
          <>
            <CodeInput value={code} onChange={setCode} label={t("reset.code.label")} invalid={codeWrong} />
            <div className="entry-aux">
              <button type="button" className="entry-link" disabled={left > 0 || phase !== "idle"} onClick={() => void resend()}>
                {left > 0 ? t("signUp:verify.resendIn", { time }) : t("signUp:verify.resend")}
              </button>
              <button type="button" className="entry-link" onClick={back}>
                {t(staff ? "reset.changeStaff" : "signUp:verify.change")}
              </button>
            </div>
          </>
        )}
        {step === "password" && (
          <PasswordFields
            username={name}
            label={t("reset.password.label")}
            password={password}
            confirm={confirm}
            onPassword={setPassword}
            onConfirm={setConfirm}
            wrong={faults}
            fields={fields}
          />
        )}
        <div className="entry-dock">
          <GoButton phase={phase} going={t(saves ? "reset.saving" : "reset.sending")} done={t("reset.saved")}>
            {t(saves ? "reset.save" : step === "account" ? "reset.send" : "signUp:next")}
          </GoButton>
        </div>
      </form>
    </EntryPage>
  );
}
