/** Light, dark, or as the device has it: beside the language wherever that is, and in Account. */

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { THEMES, setTheme, useTheme } from "../theme";
import { ChoiceMenu } from "./ChoiceMenu";
import { Device, Moon, Sun } from "./icons";

const ICONS = { light: Sun, dark: Moon, system: Device };

/** With children, the button is whatever they say (a settings row); without, a sign of what is chosen. */
export function ThemeSwitcher({ className, children }: { className?: string; children?: ReactNode }) {
  const { t } = useTranslation("common");
  const theme = useTheme();
  const Sign = ICONS[theme];
  return (
    <ChoiceMenu
      label={t("theme")}
      icon={<Sign size={18} />}
      className={className}
      options={THEMES.map((id) => ({ id, label: t(`themes.${id}`) }))}
      value={theme}
      onChange={setTheme}
    >
      {children}
    </ChoiceMenu>
  );
}
