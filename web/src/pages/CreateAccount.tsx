/**
 * Creating a patient account (FR-ACC-01), in three short steps: who you are,
 * how the hospital reaches you, and your password.
 *
 * The name is asked in two parts because the person record keeps them apart.
 * The date of birth is asked, never an age (FR-ACC-14). Agreeing to the terms
 * is a choice of its own, made with both documents at hand (FR-PRV-01).
 *
 * The step is kept in the history entry, so a phone's Back goes to the step
 * before. What was typed is kept only in memory, never in the history.
 */

import { resendSignUpCode, signInWithRedirect, signUp } from "aws-amplify/auth";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import { configureFor } from "../auth/config";
import { pastEarlier } from "../auth/earlier";
import { errorName, messageFor } from "../auth/errors";
import { allMet, passwordRules } from "../auth/passwordRules";
import { countryName, HOME_COUNTRY, normalisePhone } from "../auth/phone";
import { BirthDateField, birthDate } from "../components/BirthDateField";
import { Checkbox, Divider, Field, Notice } from "../components/controls";
import { EntryPage, GoButton, GoogleButton } from "../components/EntryPage";
import { isEmail, isName, isPhone } from "../components/fieldRules";
import { LegalText, useLegal } from "../components/Legal";
import { RuleList } from "../components/NewPassword";
import { PhoneField } from "../components/PhoneField";
import { useTouched } from "../components/useTouched";
import { useLanguage } from "../i18n/LanguageProvider";
import { BLANK, draft, type Details } from "./signUpDraft";

type Name = "givenName" | "familyName" | "born" | "email" | "phone" | "password" | "confirm" | "terms";
const STEPS: readonly (readonly Name[])[] = [
  ["givenName", "familyName", "born"],
  ["email", "phone"],
  ["password", "confirm", "terms"],
];
const TITLES = ["you", "contact", "password"] as const;
const CONTACT = 1;

interface Place {
  step?: number;
  /** Reached from the step before, so Back is the history's own. */
  pushed?: boolean;
  /** Come back from the code page to correct the email. */
  again?: boolean;
}

export function CreateAccount() {
  const { t, i18n } = useTranslation("signUp");
  const { language } = useLanguage();
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const place = (state ?? {}) as Place;
  const legal = useLegal();
  const [details, setDetails] = useState<Details>(() => (place.again ? draft.read() : BLANK));
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [terms, setTerms] = useState(false);
  const [taken, setTaken] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "form" | "google">("idle");
  const { form, said, leaving, refuse } = useTouched<Name>();

  useEffect(() => configureFor("patient"), []);

  const set = (name: keyof Details) => (value: string) => setDetails((now) => ({ ...now, [name]: value }));
  const rules = passwordRules(password);
  const missing = (name: "givenName" | "familyName") =>
    !details[name].trim() ? t(`missing.${name}`) : isName(details[name]) ? null : t("missing.nameWrong");
  const wrong: Record<Name, string | null> = {
    givenName: missing("givenName"),
    familyName: missing("familyName"),
    born: birthDate(details.born) ? null : t("missing.born"),
    email: !details.email.trim()
      ? t("missing.email")
      : !isEmail(details.email)
        ? t("missing.emailWrong")
        : taken === details.email.trim()
          ? t("signIn:errors.UsernameExistsException")
          : null,
    phone: isPhone(details.phone, details.country)
      ? null
      : t(details.country === HOME_COUNTRY ? "missing.phoneHome" : "missing.phone", {
          country: countryName(details.country, i18n.resolvedLanguage),
        }),
    password: !password ? t("missing.password") : allMet(rules) ? null : t("missing.passwordWrong"),
    confirm: !confirm ? t("missing.confirm") : confirm === password ? null : t("missing.confirmWrong"),
    terms: terms ? null : t("missing.terms"),
  };
  // A reload forgets what was typed, so nobody stands on a step whose
  // earlier ones are empty.
  const firstOpen = STEPS.findIndex((names) => names.some((name) => wrong[name]));
  const wanted = Math.min(place.step ?? 0, STEPS.length - 1);
  const at = firstOpen === -1 ? wanted : Math.min(wanted, firstOpen);

  // Each new step starts in its first field.
  const shown = useRef(at);
  useEffect(() => {
    if (shown.current === at) return;
    shown.current = at;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"], input:not([tabindex="-1"])')?.focus();
  }, [at, form]);

  const go = (step: number, options: { replace: boolean }) =>
    void navigate(pathname, { replace: options.replace, state: { step, pushed: !options.replace } satisfies Place });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (phase !== "idle") return;
    setFailure(null);
    const names = STEPS[at]!.filter((name) => wrong[name]);
    if (names.length) return refuse(names);
    if (at < STEPS.length - 1) return go(at + 1, { replace: false });

    const email = details.email.trim();
    setPhase("form");
    try {
      await signUp({
        username: email,
        password,
        options: {
          // Signs the patient straight in once the emailed code is accepted.
          autoSignIn: true,
          userAttributes: {
            email,
            phone_number: normalisePhone(details.phone, details.country),
            given_name: details.givenName.trim(),
            family_name: details.familyName.trim(),
            birthdate: birthDate(details.born) ?? "",
            // The email with the code, and every notice after it, in the language of this screen.
            locale: language,
          },
        },
      });
      draft.keep(details);
      navigate("/verify-email", { state: { email } });
    } catch (caught) {
      setPhase("idle");
      if (errorName(caught) === "UsernameExistsException") {
        // Begun before and never confirmed: a new code goes to the address, and
        // they carry on from there. Refused for an account already in use.
        const unfinished = await resendSignUpCode({ username: email }).then(
          () => true,
          () => false,
        );
        if (unfinished) {
          draft.keep(details);
          navigate("/verify-email", { state: { email, earlier: true, resent: true } });
          return;
        }
        setTaken(email);
        go(CONTACT, { replace: true });
        refuse(["email"]);
      } else {
        setFailure(messageFor(caught));
        refuse([]);
      }
    }
  }

  async function withGoogle() {
    setFailure(null);
    setPhase("google");
    try {
      await pastEarlier(() => signInWithRedirect({ provider: "Google" }));
    } catch (caught) {
      setFailure(messageFor(caught));
      setPhase("idle");
    }
  }

  const busy = phase !== "idle";
  const title = TITLES[at]!;
  return (
    <EntryPage
      title={t(`${title}.title`)}
      lede={t(`${title}.lede`)}
      link={{ to: "/sign-in", text: t("signIn") }}
      step={{
        at,
        of: STEPS.length,
        onBack: at === 0 ? undefined : () => (place.pushed && wanted === at ? void navigate(-1) : go(at - 1, { replace: true })),
      }}
    >
      <form ref={form} className="people-form entry-form" onSubmit={submit} noValidate>
        {failure && <Notice tone="error">{failure}</Notice>}
        {at === 0 && (
          <>
            <div className="people-pair entry-pair">
              <div {...leaving("givenName")}>
                <Field
                  label={t("givenName")}
                  autoComplete="given-name"
                  placeholder=" "
                  value={details.givenName}
                  onChange={(event) => set("givenName")(event.target.value)}
                  error={said("givenName", wrong.givenName)}
                />
              </div>
              <div {...leaving("familyName")}>
                <Field
                  label={t("familyName")}
                  autoComplete="family-name"
                  placeholder=" "
                  value={details.familyName}
                  onChange={(event) => set("familyName")(event.target.value)}
                  error={said("familyName", wrong.familyName)}
                />
              </div>
            </div>
            <div {...leaving("born")}>
              <BirthDateField
                label={t("born")}
                hint={t("bornHint")}
                value={details.born}
                onChange={set("born")}
                error={said("born", wrong.born)}
              />
            </div>
          </>
        )}
        {at === 1 && (
          <>
            <div {...leaving("email")}>
              <Field
                label={t("email")}
                hint={t("emailHint")}
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder=" "
                value={details.email}
                onChange={(event) => set("email")(event.target.value)}
                error={said("email", wrong.email)}
              />
            </div>
            <div {...leaving("phone")}>
              <PhoneField
                label={t("phone")}
                hint={t("phoneHint")}
                value={details.phone}
                onChange={set("phone")}
                country={details.country}
                onCountry={(country) => setDetails((now) => ({ ...now, country }))}
                error={said("phone", wrong.phone)}
              />
            </div>
          </>
        )}
        {at === 2 && (
          <>
            {/* So a password manager knows whose password this is. */}
            <input
              className="visually-hidden"
              type="email"
              autoComplete="username"
              value={details.email.trim()}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
            />
            <div {...leaving("password")}>
              <Field
                label={t("password.label")}
                type="password"
                autoComplete="new-password"
                placeholder=" "
                revealable
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                error={said("password", wrong.password)}
              />
              <RuleList rules={rules} />
            </div>
            <div {...leaving("confirm")}>
              <Field
                label={t("confirm")}
                type="password"
                autoComplete="new-password"
                placeholder=" "
                revealable
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                error={said("confirm", wrong.confirm)}
              />
            </div>
            <div className="entry-terms">
              <Checkbox checked={terms} onChange={setTerms}>
                <LegalText onOpen={legal.open} />
              </Checkbox>
              {said("terms", wrong.terms) && <p className="field-error">{wrong.terms}</p>}
            </div>
          </>
        )}
        <div className="entry-dock">
          <GoButton phase={phase === "form" ? "working" : "idle"} going={t("going")} done={t("going")} disabled={busy}>
            {t(at < STEPS.length - 1 ? "next" : "go")}
          </GoButton>
          {at === 0 && (
            <>
              <Divider>{t("signIn:or")}</Divider>
              <GoogleButton busy={phase === "google"} disabled={busy} onClick={withGoogle} />
            </>
          )}
        </div>
      </form>
      {legal.dialog}
    </EntryPage>
  );
}
