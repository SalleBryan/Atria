/**
 * The base of the side menu, the same for patients, staff and administrators
 * (2026-12-23): Account, the language and signing out, kept together and apart
 * from the places above them. The person's initials are the Account item, so
 * who is signed in is said once. A phone has Account in its bar, and the
 * language and signing out inside it.
 */

import { NavLink } from "react-router-dom";

import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { SignOutMenu } from "./SignOutMenu";
import { SignOut } from "./icons";

export function MenuBase({ to, face, label, signOut }: { to: string; face: string; label: string; signOut: string }) {
  return (
    <div className="side-base">
      <NavLink to={to} className="side-item side-account" aria-label={label}>
        <span className="side-icon">
          <span className="nav-face" aria-hidden="true">
            {face}
          </span>
        </span>
        <span>{label}</span>
      </NavLink>
      <LanguageSwitcher />
      <SignOutMenu className="icon-button" label={signOut} align="start">
        <SignOut size={18} />
      </SignOutMenu>
    </div>
  );
}
