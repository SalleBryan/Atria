/** Language menu: the same list as the colours', no native select. */

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ChoiceMenu } from "../components/ChoiceMenu";
import { Globe } from "../components/icons";
import { OFFERED, useLanguage } from "./LanguageProvider";

/** With children, the button is whatever they say (a settings row); without, the globe. */
export function LanguageSwitcher({ className, children }: { className?: string; children?: ReactNode }) {
  const { t } = useTranslation("common");
  const { language, setLanguage } = useLanguage();
  return (
    <ChoiceMenu
      label={t("language")}
      icon={<Globe size={18} />}
      className={className}
      options={OFFERED.map((id) => ({ id, label: t(`languages.${id}`) }))}
      value={language}
      onChange={setLanguage}
    >
      {children}
    </ChoiceMenu>
  );
}
