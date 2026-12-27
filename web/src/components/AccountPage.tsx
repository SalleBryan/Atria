/**
 * Account, for every user of the platform (2026-12-23): who is signed in, the
 * sections of their account, and the one that is open.
 *
 * On a laptop the person and the sections stand beside the open section, and
 * the language and signing out are at the base of the menu. A tablet lays the
 * same out from top to bottom. A phone has a settings list, as the apps people
 * already use do: each row opens on its own page, and the list also holds the
 * language and signing out. The section is in the address (?section=), so the
 * phone's own Back returns to the list.
 */

import type { ComponentType, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";

import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { useLanguage } from "../i18n/LanguageProvider";
import { useTier } from "../layout/fit";
import { useTheme } from "../theme";
import { useRipples } from "./controls";
import { ChevronLeft, ChevronRight, Clipboard, Globe, SignOut, Sun } from "./icons";
import { SignOutMenu } from "./SignOutMenu";
import { ThemeSwitcher } from "./ThemeSwitcher";

type Icon = ComponentType<{ size?: number }>;

export interface AccountSection {
  id: string;
  label: string;
  /** What is inside, for the phone's list. */
  about: string;
  icon: Icon;
  content: ReactNode;
}

export function AccountPage({
  kind,
  name,
  contact,
  face,
  sections,
}: {
  /** Whose account this is: a patient's, or the staff role. */
  kind: string;
  name: string;
  contact: string;
  face: string;
  sections: [AccountSection, ...AccountSection[]];
}) {
  const { t } = useTranslation("account");
  const { language } = useLanguage();
  const theme = useTheme();
  const [params] = useSearchParams();
  const phone = useTier() === "mobile";
  const asked = sections.find((s) => s.id === params.get("section"));
  // A phone starts from the list; wider, the first section is already open.
  const open = asked ?? (phone ? undefined : sections[0]);
  const list = !phone || !open;

  return (
    <div className="care-account">
      <h1 className="visually-hidden">{t("title")}</h1>
      {list && (
        <div className="account-side">
          <section className="account-me" aria-label={t("yourAccount")}>
            <span className="account-face" aria-hidden="true">
              {face}
            </span>
            <span className="account-who-text">
              <span className="account-kind">{kind}</span>
              <span className="account-me-name">{name}</span>
              <span className="account-contact">{contact}</span>
            </span>
          </section>

          <nav className="account-sections" aria-label={t("sectionsLabel")}>
            {sections.map((section) => (
              <SectionLink key={section.id} section={section} current={section === open} replace={!phone} />
            ))}
          </nav>

          {phone && (
            <div className="account-sections">
              <ThemeSwitcher className="account-link">
                <span className="account-link-icon" aria-hidden="true">
                  <Sun size={20} />
                </span>
                <span className="account-link-text">
                  <span className="account-link-title">{t("common:theme")}</span>
                  <span className="account-link-sub">{t(`common:themes.${theme}`)}</span>
                </span>
                <ChevronRight size={18} />
              </ThemeSwitcher>
              <LanguageSwitcher className="account-link">
                <span className="account-link-icon" aria-hidden="true">
                  <Globe size={20} />
                </span>
                <span className="account-link-text">
                  <span className="account-link-title">{t("common:language")}</span>
                  <span className="account-link-sub">{t(`common:languages.${language}`)}</span>
                </span>
                <ChevronRight size={18} />
              </LanguageSwitcher>
              <Link className="account-link" to="/terms">
                <span className="account-link-icon" aria-hidden="true">
                  <Clipboard size={20} />
                </span>
                <span className="account-link-text">
                  <span className="account-link-title">{t("legal")}</span>
                </span>
                <ChevronRight size={18} />
              </Link>
              <SignOutMenu className="account-link account-link-out">
                <span className="account-link-icon" aria-hidden="true">
                  <SignOut size={20} />
                </span>
                <span className="account-link-text">
                  <span className="account-link-title">{t("signOut")}</span>
                </span>
              </SignOutMenu>
            </div>
          )}
          {!phone && (
            <Link className="account-legal" to="/terms">
              {t("legal")}
            </Link>
          )}
        </div>
      )}

      {open && (
        <section className="account-open" aria-labelledby="section-title" key={open.id}>
          <header className="account-open-head">
            {phone && (
              <Link className="icon-button" to="?" replace aria-label={t("back")}>
                <ChevronLeft size={22} />
              </Link>
            )}
            <h2 id="section-title">{open.label}</h2>
          </header>
          {open.content}
        </section>
      )}
    </div>
  );
}

function SectionLink({ section, current, replace }: { section: AccountSection; current: boolean; replace: boolean }) {
  const { start, layer } = useRipples();
  const { icon: IconComponent } = section;
  return (
    <Link
      className={`account-link${current ? " account-link-on" : ""}`}
      to={`?section=${section.id}`}
      replace={replace}
      aria-current={current ? "true" : undefined}
      onPointerDown={start}
    >
      {layer}
      <span className="account-link-icon" aria-hidden="true">
        <IconComponent size={20} />
      </span>
      <span className="account-link-text">
        <span className="account-link-title">{section.label}</span>
        <span className="account-link-sub">{section.about}</span>
      </span>
      <ChevronRight size={18} />
    </Link>
  );
}

/** Rows on one white surface. */
export function AccountGroup({ children }: { children: ReactNode }) {
  return <div className="account-group">{children}</div>;
}

/** Something the account holds: its name, small, over its value. */
export function Fact({ label, value, end }: { label: string; value: string; end?: ReactNode }) {
  return (
    <div className="account-row-plain">
      <span className="account-row-text">
        <span className="account-row-label">{label}</span>
        <span className="account-row-value">{value}</span>
      </span>
      {end}
    </div>
  );
}

/** Something Atria does for the person: what it is, over how it works. */
export function Setting({ title, sub, end }: { title: string; sub: string; end?: ReactNode }) {
  return (
    <div className="account-row-plain">
      <span className="account-row-text">
        <span className="account-row-value">{title}</span>
        <span className="account-row-sub">{sub}</span>
      </span>
      {end}
    </div>
  );
}

/** The colours, among the details of an account. A phone has them in the list before it. */
export function ThemeSetting() {
  const { t } = useTranslation("common");
  const theme = useTheme();
  if (useTier() === "mobile") return null;
  return (
    <AccountGroup>
      <Setting
        title={t("theme")}
        sub={t("themeAbout")}
        end={<ThemeSwitcher className="account-change">{t(`themes.${theme}`)}</ThemeSwitcher>}
      />
    </AccountGroup>
  );
}

export function ChangeButton({
  label,
  onClick,
  danger,
  disabled,
  children,
}: {
  label?: string;
  disabled?: boolean;
  onClick: () => void;
  danger?: boolean;
  children: ReactNode;
}) {
  const { start, layer } = useRipples();
  return (
    <button
      type="button"
      className={`account-change${danger ? " account-change-danger" : ""}`}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      onPointerDown={start}
    >
      {layer}
      {children}
    </button>
  );
}
