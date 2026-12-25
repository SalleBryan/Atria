/**
 * The frame of every page a patient passes on the way in: sign in, create
 * account, confirm the email, finish the account.
 *
 * The form is the page. A laptop shows the landing page's photograph beside
 * it, an upright tablet shows it above, and a phone leaves it out and keeps
 * the actions at the foot of the screen, under the thumb.
 */

import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import doctorPhone from "../assets/doctor-phone.webp";
import google from "../assets/google.svg";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { RippleButton } from "./controls";
import { CheckMark, ChevronLeft, Pulse } from "./icons";
import { LoadingIndicator } from "./LoadingIndicator";

/** The photograph arrives once; moving on to the next page leaves it still. */
let photographSeen = false;

export function EntryPage({
  title,
  lede,
  link,
  help,
  step,
  children,
}: {
  title: string;
  lede?: ReactNode;
  /** The one other place to go, in the header. */
  link?: { to: string; text: string };
  help?: ReactNode;
  step?: { at: number; of: number; onBack?: () => void };
  children: ReactNode;
}) {
  const { t } = useTranslation("signIn");
  const [still] = useState(photographSeen);
  useEffect(() => {
    photographSeen = true;
  }, []);
  return (
    <div className={`entry${still ? " entry-still" : ""}`}>
      <aside className="entry-photo" aria-hidden="true">
        <img src={doctorPhone} width="1600" height="1067" alt="" />
        <p className="entry-pitch">{t("pitch")}</p>
        <p className="entry-pitch-sub">{t("pitchSub")}</p>
      </aside>

      <div className="entry-side">
        <header className="entry-bar">
          <Link className="entry-logo" to="/" aria-label={t("home")}>
            <span className="entry-mark">
              <Pulse size={22} />
            </span>
            ATRIA
          </Link>
          {link && (
            <Link className="entry-staff" to={link.to}>
              {link.text}
            </Link>
          )}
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
    <RippleButton className="entry-google" disabled={disabled} aria-busy={busy || undefined} onClick={onClick}>
      {busy ? <LoadingIndicator size={20} label={t("going")} /> : <img src={google} width="20" height="20" alt="" />}
      {t("google")}
    </RippleButton>
  );
}
