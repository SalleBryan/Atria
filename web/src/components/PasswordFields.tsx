/**
 * Choosing a password: the field with its rules, and the same again to
 * confirm. Creating an account, resetting a password and a first sign-in share
 * it, so they can never disagree about the rules.
 */

import { useTranslation } from "react-i18next";

import { allMet, MIN_LENGTH, passwordRules, type Rule } from "../auth/passwordRules";
import { Field } from "./controls";
import { CheckMark } from "./icons";
import type { useTouched } from "./useTouched";

export type PasswordName = "password" | "confirm";

/** What is wrong with each of the two, if anything; `temporary` only on a first sign-in (ADR 0018). */
export function usePasswordFaults(password: string, confirm: string, temporary?: string): Record<PasswordName, string | null> {
  const { t } = useTranslation("signUp");
  return {
    password: !password ? t("missing.password") : allMet(passwordRules(password, temporary)) ? null : t("missing.passwordWrong"),
    confirm: !confirm ? t("missing.confirm") : confirm === password ? null : t("missing.confirmWrong"),
  };
}

export function PasswordFields({
  username,
  label,
  password,
  confirm,
  temporary,
  onPassword,
  onConfirm,
  wrong,
  fields,
}: {
  /** So a password manager knows whose password this is. */
  username: string;
  label: string;
  password: string;
  confirm: string;
  /** The temporary password, on a first sign-in only (ADR 0018). */
  temporary?: string;
  onPassword: (value: string) => void;
  onConfirm: (value: string) => void;
  wrong: Record<PasswordName, string | null>;
  fields: Pick<ReturnType<typeof useTouched<PasswordName>>, "said" | "leaving">;
}) {
  const { t } = useTranslation("signUp");
  return (
    <>
      <input className="visually-hidden" type="text" autoComplete="username" value={username} readOnly tabIndex={-1} aria-hidden="true" />
      <div {...fields.leaving("password")}>
        <Field
          label={label}
          type="password"
          autoComplete="new-password"
          placeholder=" "
          revealable
          value={password}
          onChange={(event) => onPassword(event.target.value)}
          error={fields.said("password", wrong.password)}
        />
        <RuleList rules={passwordRules(password, temporary)} />
      </div>
      <div {...fields.leaving("confirm")}>
        <Field
          label={t("confirm")}
          type="password"
          autoComplete="new-password"
          placeholder=" "
          revealable
          value={confirm}
          onChange={(event) => onConfirm(event.target.value)}
          error={fields.said("confirm", wrong.confirm)}
        />
      </div>
    </>
  );
}

function RuleList({ rules }: { rules: readonly Rule[] }) {
  const { t } = useTranslation("common");
  return (
    <ul className="rules" aria-label={t("password.rules.title")}>
      {rules.map((rule) => (
        <li key={rule.id} className={`rule${rule.met ? " rule-met" : ""}`}>
          <span className="rule-dot" aria-hidden="true">
            <CheckMark size={11} />
          </span>
          {t(`password.rules.${rule.id}`, { count: MIN_LENGTH })}
          <span className="visually-hidden">, {t(rule.met ? "password.rules.met" : "password.rules.unmet")}</span>
        </li>
      ))}
    </ul>
  );
}
