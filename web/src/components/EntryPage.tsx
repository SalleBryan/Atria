/**
 * The frame of every page on the way in: signing in, creating an account and
 * the steps around them, for patients and for staff. Staff have their own
 * photograph and line, so nobody takes one door for the other.
 *
 * The form is the page. A laptop shows a photograph from the landing page beside
 * it, an upright tablet shows it above, and a phone leaves it out and keeps
 * the actions at the foot of the screen, under the thumb.
 */

import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import doctorCoat from "../assets/doctor-coat.webp";
import doctorPhone from "../assets/doctor-phone.webp";
import google from "../assets/google.svg";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { RippleButton } from "./controls";
import { CheckMark, ChevronLeft, Pulse } from "./icons";
import { LoadingIndicator } from "./LoadingIndicator";
import { ThemeSwitcher } from "./ThemeSwitcher";

/** The photograph arrives once; moving on to the next page leaves it still. */
let photographSeen: string | null = null;

export function EntryPage({
  staff = false,
  title,
  lede,
  link,
  help,
  step,
  children,
}: {
  staff?: boolean;
  title: string;
  lede?: ReactNode;
  /** The one other place to go, in the header. */
  link?: { text: string } & ({ to: string } | { onClick: () => void });
  help?: ReactNode;
  step?: { at: number; of: number; onBack?: () => void };
  children: ReactNode;
}) {
  const { t } = useTranslation("signIn");
  const photograph = staff ? doctorCoat : doctorPhone;
  const [still] = useState(photographSeen === photograph);
  useEffect(() => {
    photographSeen = photograph;
  }, [photograph]);
  return (
    <div className={`entry${still ? " entry-still" : ""}${staff ? " entry-for-staff" : ""}`}>
      <aside className="entry-photo" aria-hidden="true">
        <img src={photograph} width={staff ? 660 : 1600} height={staff ? 800 : 1067} alt="" />
        <p className="entry-pitch">{t(staff ? "console.pitch" : "pitch")}</p>
        <p className="entry-pitch-sub">{t(staff ? "console.pitchSub" : "pitchSub")}</p>
      </aside>

      <div className="entry-side">
        <header className="entry-bar">
          <Link className="entry-logo" to="/" aria-label={t("home")}>
            <span className="entry-mark">
              <Pulse size={22} />
            </span>
            <span>
              ATRIA
              {staff && <small>{t("console.name")}</small>}
            </span>
          </Link>
          {link &&
            ("to" in link ? (
              <Link className="entry-staff" to={link.to}>
                {link.text}
              </Link>
            ) : (
              <button type="button" className="entry-staff" onClick={link.onClick}>
                {link.text}
              </button>
            ))}
          <ThemeSwitcher className="entry-language" />
          <LanguageSwitcher className="entry-language" />
        </header>

        <main key={step?.at} className="entry-main">
          {step && (
            <div className="entry-step">
              {step.onBack && (
                <button type="button" className="entry-back" onClick={step.onBack} aria-label={t("back")}>
                  <ChevronLeft size={20} />
                </button>
              )}
              <span>{t("step", { at: step.at + 1, of: step.of })}</span>
              <span className="entry-bars" aria-hidden="true">
                {Array.from({ length: step.of }, (_, i) => (
                  <i key={i} className={i <= step.at ? "on" : ""} />
                ))}
              </span>
            </div>
          )}
          <h1>{title}</h1>
          {lede && <p className="entry-lede">{lede}</p>}
          {children}
        </main>
        <p className="entry-help">
          {help}
          <span className="entry-legal">
            <Link to="/terms">{t("common:legal.terms")}</Link>
            <Link to="/privacy">{t("common:legal.privacy")}</Link>
          </span>
        </p>
      </div>
    </div>
  );
}

/** The page's one action: a pill that closes to a circle while it works, then shows a check. */
export function GoButton({
  phase,
  going,
  done,
  disabled,
  children,
}: {
  phase: "idle" | "working" | "done";
  going: string;
  done: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <RippleButton
      type="submit"
      className={`entry-go${phase === "idle" ? "" : " entry-go-round"}`}
      disabled={disabled || phase !== "idle"}
      aria-busy={phase === "working" || undefined}
      aria-label={phase === "done" ? done : phase === "working" ? going : undefined}
    >
      {phase === "done" ? (
        <span className="entry-done">
          <CheckMark size={26} />
        </span>
      ) : phase === "working" ? (
        <LoadingIndicator size={26} label={going} />
      ) : (
        children
      )}
    </RippleButton>
  );
}

export function GoogleButton({ busy, disabled, onClick }: { busy: boolean; disabled: boolean; onClick: () => void }) {
  const { t } = useTranslation("signIn");
  return (
    <RippleButton className="entry-other" disabled={disabled} aria-busy={busy || undefined} onClick={onClick}>
      {busy ? <LoadingIndicator size={20} label={t("going")} /> : <img src={google} width="20" height="20" alt="" />}
      {t("google")}
    </RippleButton>
  );
}
