/** What a clinician's account needs besides the person: asked when it is created, and corrected later. */

import { useTranslation } from "react-i18next";

import { PACK } from "../auth/phone";
import { Field, RippleButton } from "../components/controls";
import { CheckMark } from "../components/icons";
import type { useTouched } from "./people";

export interface Professional {
  specialty: string;
  registrationYear: string;
  ordreNumber: string;
  languages: string[];
}
export const PROFESSIONAL = ["specialty", "registrationYear", "ordreNumber", "languages"] as const;
export type ProfessionalField = (typeof PROFESSIONAL)[number];

/** The Order's roll goes back this far at most. */
const FIRST_YEAR = 1950;

/** Which of them are missing or cannot be right. */
export function wrongProfessional(of: Professional, ordreNeeded: boolean): Record<ProfessionalField, boolean> {
  const year = Number(of.registrationYear);
  return {
    specialty: !of.specialty.trim(),
    registrationYear: !(Number.isInteger(year) && year >= FIRST_YEAR && year <= new Date().getFullYear()),
    ordreNumber: ordreNeeded && !of.ordreNumber.trim(),
    languages: !of.languages.length,
  };
}

export function ProfessionalFields({
  value,
  onChange,
  ordreNeeded,
  fields,
  also = [],
}: {
  value: Professional;
  onChange: (next: Professional) => void;
  ordreNeeded: boolean;
  fields: Pick<ReturnType<typeof useTouched<ProfessionalField>>, "said" | "leaving">;
  /** Languages already on the account that the region does not list. */
  also?: string[];
}) {
  const { t } = useTranslation("staffAccounts");
  const wrong = wrongProfessional(value, ordreNeeded);
  const said = (name: ProfessionalField) => fields.said(name, wrong[name] ? t(`wrong.${name}`) : null);
  const text = (name: Exclude<ProfessionalField, "languages">) => ({
    placeholder: " ",
    autoComplete: "off",
    value: value[name],
    error: said(name),
    onChange: (event: { target: { value: string } }) => onChange({ ...value, [name]: event.target.value }),
    ...fields.leaving(name),
  });
  const flip = (code: string) =>
    onChange({
      ...value,
      languages: value.languages.includes(code) ? value.languages.filter((c) => c !== code) : [...value.languages, code],
    });
  return (
    <>
      <Field label={t("create.specialty")} {...text("specialty")} />
      <div className="people-pair">
        <Field label={t("create.year")} inputMode="numeric" maxLength={4} {...text("registrationYear")} />
        <Field label={t("create.ordre")} {...text("ordreNumber")} />
      </div>
      <div className="people-languages" role="group" aria-label={t("create.languages")} {...fields.leaving("languages")}>
        <span>{t("create.languages")}</span>
        <div>
          {[...new Set([...(PACK.languages ?? ["fr", "en"]).map(String), ...also])].map((code) => {
            const on = value.languages.includes(code);
            return (
              <RippleButton
                key={code}
                className={`people-pill${on ? " people-pill-main" : ""}`}
                aria-pressed={on}
                onClick={() => flip(code)}
              >
                {on && <CheckMark size={14} />}
                {t(`language.${code}`, { defaultValue: code })}
              </RippleButton>
            );
          })}
        </div>
        {said("languages") && <p className="field-error">{said("languages")}</p>}
      </div>
    </>
  );
}
