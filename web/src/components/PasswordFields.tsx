/**
 * Choosing a password: the field with its rules, and the same again to
 * confirm. Creating an account and resetting a password share it, so the
 * two can never disagree about the rules.
 */

import { useTranslation } from "react-i18next";

import { allMet, passwordRules } from "../auth/passwordRules";
import { Field } from "./controls";
import { RuleList } from "./NewPassword";
import type { useTouched } from "./useTouched";

export type PasswordName = "password" | "confirm";

/** What is wrong with each of the two, if anything. */
export function usePasswordFaults(password: string, confirm: string): Record<PasswordName, string | null> {
  const { t } = useTranslation("signUp");
  return {
    password: !password ? t("missing.password") : allMet(passwordRules(password)) ? null : t("missing.passwordWrong"),
    confirm: !confirm ? t("missing.confirm") : confirm === password ? null : t("missing.confirmWrong"),
  };
}

export function PasswordFields({
  username,
  label,
  password,
  confirm,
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
        <RuleList rules={passwordRules(password)} />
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
