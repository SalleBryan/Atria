/**
 * The front page, "Desktop · Landing" (113:2): the healthcare institution's
 * own page, which sends a patient to sign in or create an account and a
 * member of staff to the staff console.
 *
 * Every tenant will have its own site (Phase 3), so the institution's name
 * and place come from the tenant profile (src/tenant.ts), never a literal.
 * Where the frame shows what Phase 1 does not have, the nearest true thing
 * stands in: the frame's "Clinics" link would list the units publicly, which
 * needs a public API, so it is left out; "Find a clinician" asks the patient
 * to sign in first; and "Help" says where help is, the front desk. The cards
 * on the right are an illustration of the app, not anybody's appointment,
 * around a stock portrait (Unsplash License) in a morphing M3 shape; it
 * stands for no one at the hospital.
 *
 * A phone gets one calm screen: the bar keeps the logo and a menu that holds
 * the links, then the portrait with one card, the headline and the two ways
 * in. `landing-wide` marks the words only wider screens have room for.
 *
 * Someone already signed in never sees this page: they go to their dashboard.
 */

import { type CSSProperties, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import doctorCoat from "../assets/doctor-coat.webp";
import pulseLine from "../assets/landing-pulse.svg";
import { RippleButton } from "../components/controls";
import { ArrowUpRight, Close, Help, Menu, Pin, Pulse, Search, Shield, Stethoscope } from "../components/icons";
import { Sheet } from "../components/Sheet";
import { TENANT } from "../tenant";
import { rememberHome, useLightOnly } from "../theme";
import { LandingMore, Rise } from "./LandingMore";

export function Landing() {
  const { t } = useTranslation("landing");
  useLightOnly();
  useEffect(() => rememberHome(false), []);
  const [help, setHelp] = useState(false);
  const [menu, setMenu] = useState(false);
  return (
    // The page scrolls, zoomed as a whole: the hero is its first screen and
    // the sections below say what Atria is and how to use it.
    <div className="landing-page">
      <div className="landing">
        <span className="orb landing-orb-a" aria-hidden="true" />
        <span className="orb landing-orb-b" aria-hidden="true" />
        <span className="orb landing-orb-c" aria-hidden="true" />

        <header className="landing-bar">
          <span className="landing-logo">
            <span className="logo-mark">
              <Pulse size={23} />
            </span>
            <span className="landing-wordmark">ATRIA</span>
          </span>
          <nav className="landing-links" aria-label={t("nav.label")}>
            <span className="landing-link landing-link-on" aria-current="page">
              {t("nav.patients")}
            </span>
            <a className="landing-link" href="#how">
              {t("nav.how")}
            </a>
            <Link className="landing-link" to="/sign-in">
              {t("nav.find")}
            </Link>
            <button type="button" className="landing-link" aria-expanded={help} onClick={() => setHelp((open) => !open)}>
              {t("nav.help")}
            </button>
          </nav>
          <span className="landing-push" />
          <Link className="landing-staff" to="/staff/sign-in">
            {t("nav.staff")}
          </Link>
          <Link className="landing-sign-in" to="/sign-in">
            {t("nav.signIn")}
          </Link>
          <RippleButton className="landing-menu" aria-label={t("nav.menu")} aria-haspopup="dialog" onClick={() => setMenu(true)}>
            <Menu size={22} />
          </RippleButton>
          {help && (
            <div className="landing-help" role="dialog" aria-label={t("nav.help")}>
              <button type="button" className="icon-button" aria-label={t("help.close")} onClick={() => setHelp(false)}>
                <Close size={15} />
              </button>
              <p className="landing-help-title">{t("help.title")}</p>
              <p>{t("help.body", { hospital: TENANT.name })}</p>
            </div>
          )}
        </header>

        <main className="landing-main">
          <section className="landing-hero" aria-labelledby="landing-title">
            <p className="landing-eyebrow">
              <span>
                <span className="landing-wide">{t("hero.welcome")}</span>
                {TENANT.name.toUpperCase()}
              </span>
            </p>
            <h1 id="landing-title">
              <Rise text={t("hero.title")} />
            </h1>
            <p className="landing-lede">
              {t("hero.lede")}
              <span className="landing-wide">{t("hero.ledeWide")}</span>.
            </p>
            <div className="landing-cta">
              <Link className="landing-create" to="/create-account">
                {t("hero.create")}
              </Link>
              <Link className="landing-have" to="/sign-in">
                <ArrowUpRight size={19} />
                {t("hero.have")}
              </Link>
            </div>
            <ul className="landing-trust">
              <li>
                <span className="landing-trust-icon" aria-hidden="true">
                  <Shield size={13} />
                </span>
                {t("hero.records")}
              </li>
              <li>
                <span className="landing-trust-icon" aria-hidden="true">
                  <Pin size={13} />
                </span>
                {TENANT.name}
              </li>
            </ul>
          </section>

          <div className="landing-stage" aria-hidden="true">
            <img className="landing-pulse" src={pulseLine} width="740" height="78" alt="" />
            <span className="hero-ring" />
            <img className="hero-portrait" src={doctorCoat} width="660" height="800" alt="" />
            <div className="landing-card landing-card-visit" style={{ "--i": 0 } as CSSProperties}>
              <span className="landing-card-who">
                <span className="landing-avatar">EM</span>
                <span>
                  <span className="landing-card-name">Dr Esther Mbarga</span>
                  <span className="landing-card-sub">{t("card.unit")}</span>
                </span>
              </span>
              <span className="landing-card-label">{t("card.next")}</span>
              <span className="landing-time">10:00</span>
              <span className="landing-card-sub landing-card-when">{t("card.when")}</span>
              <span className="landing-chips">
                <span className="landing-chip landing-chip-on">{t("card.confirmed")}</span>
                <span className="landing-chip">{t("card.ahead")}</span>
              </span>
            </div>
            <div className="landing-card landing-card-reminder" style={{ "--i": 1 } as CSSProperties}>
              <span className="landing-card-label">{t("card.reminder")}</span>
              <span className="landing-big">{t("card.big")}</span>
              <span className="landing-card-sub landing-card-when">{t("card.sent")}</span>
            </div>
            <div className="landing-card landing-card-week" style={{ "--i": 2 } as CSSProperties}>
              <span className="landing-card-label">{t("card.week")}</span>
              <span className="landing-big">{t("card.openings")}</span>
              <span className="landing-chips">
                <span className="landing-chip">09:30</span>
                <span className="landing-chip landing-chip-on">10:15</span>
                <span className="landing-chip">14:00</span>
              </span>
            </div>
          </div>

          <a className="landing-scroll" href="#about">
            <span className="landing-scroll-pill" aria-hidden="true">
              <span />
            </span>
            {t("hero.more")}
          </a>
        </main>
      </div>
      <LandingMore />
      {menu && (
        <Sheet title={t("nav.menu")} icon={Menu} className="landing-menu-sheet" focus="a" onClose={() => setMenu(false)}>
          <a className="landing-menu-item" href="#how" onClick={() => setMenu(false)}>
            <Pulse size={20} />
            {t("nav.how")}
          </a>
          <Link className="landing-menu-item" to="/sign-in">
            <Search size={20} />
            {t("nav.find")}
          </Link>
          <button
            type="button"
            className="landing-menu-item"
            onClick={() => {
              setMenu(false);
              setHelp(true);
            }}
          >
            <Help size={20} />
            {t("nav.help")}
          </button>
          <Link className="landing-menu-item" to="/staff/sign-in">
            <Stethoscope size={20} />
            {t("nav.staff")}
          </Link>
        </Sheet>
      )}
    </div>
  );
}
