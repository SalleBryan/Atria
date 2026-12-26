/**
 * The questions a visit asks before it (FR-BKG-15), and the patient's consent
 * to share the answers with their clinician (AD-06).
 *
 * A question is often a whole sentence, so it stands above its answer rather
 * than floating into a field's outline. Only questions marked needed have to
 * be answered; the rest can be left. The consent box is required to send
 * anything at all, and says exactly who reads the answers.
 */

import { useId } from "react";
import { useTranslation } from "react-i18next";

import type { IntakeAnswers, IntakeField, IntakeForm } from "../patient/data";
import { Checkbox, RippleButton } from "./controls";

/** The needed questions left unanswered. */
export function missingAnswers(form: IntakeForm, answers: IntakeAnswers): IntakeField[] {
  return form.fields.filter((f) => f.required && (answers[f.id] === undefined || answers[f.id] === ""));
}

/** Only what was answered, so an empty field is not sent as an answer. */
export function answered(answers: IntakeAnswers): IntakeAnswers {
  return Object.fromEntries(Object.entries(answers).filter(([, v]) => v !== "" && v !== undefined && v !== null));
}

export function IntakeFields({
  form,
  answers,
  onChange,
  consent,
  onConsent,
  clinician,
  wrong,
  consentWrong,
}: {
  form: IntakeForm;
  answers: IntakeAnswers;
  onChange: (answers: IntakeAnswers) => void;
  consent: boolean;
  onConsent: (consent: boolean) => void;
  /** Who reads the answers, by name where known. */
  clinician: string;
  /** What to say about a question, if anything. */
  wrong: (id: string) => string | undefined;
  consentWrong?: string;
}) {
  const { t } = useTranslation("findCare");
  const id = useId();
  const set = (field: string, value: string | number | boolean | undefined) => {
    const next = { ...answers };
    if (value === undefined || value === "") delete next[field];
    else next[field] = value;
    onChange(next);
  };
  return (
    <div className="intake">
      {form.fields.map((field, i) => {
        const fieldId = `${id}-${field.id}`;
        const value = answers[field.id];
        const say = wrong(field.id);
        const about = [field.hint && `${fieldId}-hint`, say && `${fieldId}-wrong`].filter(Boolean).join(" ") || undefined;
        const input = {
          id: fieldId,
          className: "intake-input",
          "aria-invalid": Boolean(say),
          "aria-describedby": about,
        };
        const choices = field.kind === "choice" || field.kind === "yesNo";
        return (
          <div key={field.id} className="intake-field" style={{ ["--i" as string]: i }}>
            <label className="intake-label" htmlFor={choices ? undefined : fieldId} id={`${fieldId}-label`}>
              {field.label} <span>{t(field.required ? "intake.needed" : "intake.optional")}</span>
            </label>
            {field.hint && (
              <p className="intake-hint" id={`${fieldId}-hint`}>
                {field.hint}
              </p>
            )}
            {field.kind === "longText" && (
              <textarea
                {...input}
                maxLength={field.max ?? 1000}
                value={typeof value === "string" ? value : ""}
                onChange={(e) => set(field.id, e.target.value)}
              />
            )}
            {field.kind === "text" && (
              <input
                {...input}
                maxLength={field.max ?? 160}
                value={typeof value === "string" ? value : ""}
                onChange={(e) => set(field.id, e.target.value)}
              />
            )}
            {field.kind === "number" && (
              <span className="intake-number">
                <input
                  {...input}
                  inputMode="numeric"
                  value={typeof value === "number" ? String(value) : ""}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
                    set(field.id, digits ? Number(digits) : undefined);
                  }}
                />
                {field.min !== undefined && field.max !== undefined && <span>{t("intake.range", { min: field.min, max: field.max })}</span>}
              </span>
            )}
            {choices && (
              <div
                className="visit-reasons"
                role="radiogroup"
                aria-labelledby={`${fieldId}-label`}
                aria-describedby={about}
                aria-invalid={Boolean(say)}
                tabIndex={say ? -1 : undefined}
              >
                {(field.kind === "yesNo"
                  ? [
                      { id: "yes", label: t("intake.yes"), value: true },
                      { id: "no", label: t("intake.no"), value: false },
                    ]
                  : (field.options ?? []).map((o) => ({ ...o, value: o.id }))
                ).map((option) => (
                  <RippleButton
                    key={option.id}
                    role="radio"
                    aria-checked={value === option.value}
                    className={value === option.value ? "visit-reason-on" : undefined}
                    onClick={() => set(field.id, value === option.value ? undefined : option.value)}
                  >
                    {option.label}
                  </RippleButton>
                ))}
              </div>
            )}
            {say && (
              <p className="intake-wrong" id={`${fieldId}-wrong`} role="alert">
                {say}
              </p>
            )}
          </div>
        );
      })}
      <div className={`intake-consent${consentWrong ? " intake-consent-wrong" : ""}`}>
        <Checkbox checked={consent} onChange={onConsent}>
          <b>{t("intake.share", { doctor: clinician })}</b>
          <span>{t("intake.shareBody")}</span>
        </Checkbox>
        {consentWrong && (
          <p className="intake-wrong" role="alert">
            {consentWrong}
          </p>
        )}
      </div>
    </div>
  );
}
