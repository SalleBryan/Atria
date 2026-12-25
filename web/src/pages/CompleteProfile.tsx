/**
 * Finishing a patient account (FR-ACC-13). Google gives Atria a name and an
 * email and nothing more, so GET /me names what the record still lacks: the
 * mobile reminders go to, the date of birth, and the agreement to the terms.
 * The patient app shows this before anything else until they are given.
 *
 * The name Google returned is shown to be checked, not taken as it is: the
 * front desk calls and finds a patient by it.
 *
 * The mobile is kept unverified; verifying it by code comes with SMS.
 */

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, type Me } from "../api/client";
import { messageFor } from "../auth/errors";
import { type CountryCode, countryName, HOME_COUNTRY, normalisePhone } from "../auth/phone";
import { useSession } from "../auth/session";
import { BirthDateField, birthDate } from "../components/BirthDateField";
import { Checkbox, Field, Notice } from "../components/controls";
import { EntryPage, GoButton } from "../components/EntryPage";
import { isName, isPhone } from "../components/fieldRules";
import { LegalText, useLegal } from "../components/Legal";
import { PhoneField } from "../components/PhoneField";
import { SignOutMenu } from "../components/SignOutMenu";
import { useTouched } from "../components/useTouched";
import { useLanguage } from "../i18n/LanguageProvider";

type Name = "givenName" | "familyName" | "phone" | "born" | "terms";

export function CompleteProfile({ me }: { me: Me }) {
  const { t } = useTranslation("signUp");
  const { language } = useLanguage();
  const { refresh } = useSession();
  const legal = useLegal();
  const missing = me.missing ?? [];
  const [givenName, setGivenName] = useState(me.givenName ?? "");
  const [familyName, setFamilyName] = useState(me.familyName ?? "");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState<CountryCode>(HOME_COUNTRY);
  const [born, setBorn] = useState("");
  const [terms, setTerms] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const { form, said, leaving, refuse } = useTouched<Name>();

  const name = (key: "givenName" | "familyName", value: string) =>
    !value.trim() ? t(`missing.${key}`) : isName(value) ? null : t("missing.nameWrong");
  const wrong: Record<Name, string | null> = {
    givenName: name("givenName", givenName),
    familyName: name("familyName", familyName),
    phone:
      !missing.includes("phone") || isPhone(phone, country)
        ? null
        : t(country === HOME_COUNTRY ? "missing.phoneHome" : "missing.phone", { country: countryName(country, language) }),
    born: !missing.includes("dateOfBirth") || birthDate(born) ? null : t("missing.born"),
    terms: !missing.includes("terms") || terms ? null : t("missing.terms"),
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (phase !== "idle") return;
    setFailure(null);
    const names = (["givenName", "familyName", "born", "phone", "terms"] as const).filter((key) => wrong[key]);
    if (names.length) return refuse(names);
    setPhase("working");
    try {
      await api("/me", {
        method: "PATCH",
        json: {
          ...(givenName.trim() !== me.givenName ? { givenName: givenName.trim() } : {}),
          ...(familyName.trim() !== me.familyName ? { familyName: familyName.trim() } : {}),
          ...(missing.includes("phone") ? { phoneE164: normalisePhone(phone, country) } : {}),
          ...(missing.includes("dateOfBirth") ? { dateOfBirth: birthDate(born) } : {}),
          ...(missing.includes("terms") ? { acceptTerms: true } : {}),
          ...(me.preferredLanguage ? {} : { preferredLanguage: language }),
        },
      });
      setPhase("done");
      await refresh("patient");
    } catch (caught) {
      setFailure(messageFor(caught));
      setPhase("idle");
      refuse([]);
    }
  }

  return (
    <EntryPage title={t("finish.title")} lede={t("finish.lede")}>
      <form ref={form} className="people-form entry-form" onSubmit={submit} noValidate>
        {failure && <Notice tone="error">{failure}</Notice>}
        <div className="people-pair entry-pair">
          <div {...leaving("givenName")}>
            <Field
              label={t("givenName")}
              autoComplete="given-name"
              placeholder=" "
              value={givenName}
              onChange={(event) => setGivenName(event.target.value)}
              error={said("givenName", wrong.givenName)}
            />
          </div>
          <div {...leaving("familyName")}>
            <Field
              label={t("familyName")}
              autoComplete="family-name"
              placeholder=" "
              value={familyName}
              onChange={(event) => setFamilyName(event.target.value)}
              error={said("familyName", wrong.familyName)}
            />
          </div>
        </div>
        {missing.includes("dateOfBirth") && (
          <div {...leaving("born")}>
            <BirthDateField label={t("born")} hint={t("bornHint")} value={born} onChange={setBorn} error={said("born", wrong.born)} />
          </div>
        )}
        {missing.includes("phone") && (
          <div {...leaving("phone")}>
            <PhoneField
              label={t("phone")}
              hint={t("phoneHint")}
              value={phone}
              onChange={setPhone}
              country={country}
              onCountry={setCountry}
              error={said("phone", wrong.phone)}
            />
          </div>
        )}
        {missing.includes("terms") && (
          <div className="entry-terms">
            <Checkbox checked={terms} onChange={setTerms}>
              <LegalText onOpen={legal.open} />
            </Checkbox>
            {said("terms", wrong.terms) && <p className="field-error">{wrong.terms}</p>}
          </div>
        )}
        <div className="entry-dock">
          <GoButton phase={phase} going={t("finish.going")} done={t("finish.done")}>
            {t("finish.go")}
          </GoButton>
          <p className="entry-new">
            {t("finish.notYou")} <SignOutMenu className="entry-link">{t("finish.signOut")}</SignOutMenu>
          </p>
        </div>
      </form>
      {legal.dialog}
    </EntryPage>
  );
}
