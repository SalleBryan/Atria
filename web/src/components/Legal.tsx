/**
 * The terms and the privacy notice (FR-PRV-01), wherever they are read: the
 * public pages (pages/LegalPage.tsx) and the dialog the sign-up forms open
 * over themselves, so reading them never costs a person what they typed.
 *
 * Every word is data, in src/i18n/locales/<language>/legal.json, so the
 * hospital and a lawyer can review it and a translator can follow it. A
 * passage nobody has settled yet is a `gap` there, and is shown as one.
 */

import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Trans, useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import "../i18n";
import { TENANT } from "../tenant";
import { Button } from "./controls";
import { Alert, ArrowUpRight, CheckMark, Close } from "./icons";

export type LegalDoc = "terms" | "privacy";
const DOCS: LegalDoc[] = ["terms", "privacy"];

interface Block {
  p?: string;
  list?: string[];
  rows?: { name: string; text: string }[];
  gap?: string;
}
export interface LegalSection {
  id: string;
  title: string;
  blocks: Block[];
}

export function useLegalText(doc: LegalDoc) {
  const { t } = useTranslation("legal");
  const words = { hospital: TENANT.name };
  // The language the text is really in: English where a translation is missing.
  const language = t("language");
  const date = new Date(`${t(`${doc}.date`)}T12:00:00Z`);
  return {
    t,
    words,
    language,
    title: t(`${doc}.title`),
    lede: t(`${doc}.lede`),
    meta: t("meta", {
      version: t(`${doc}.version`),
      date: new Intl.DateTimeFormat(language === "en" ? "en-GB" : language, {
        dateStyle: "long",
        timeZone: "UTC",
      }).format(date),
    }),
    summary: t(`${doc}.summary`, { returnObjects: true, ...words }) as string[],
    sections: t(`${doc}.sections`, { returnObjects: true, ...words }) as LegalSection[],
  };
}

/** A plain click, not one that asks for a new tab or window. */
const plain = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** The Terms and Privacy notice switch: the sign-in screens' sliding pill. */
export function LegalSwitch({ doc, onPick }: { doc: LegalDoc; onPick: (doc: LegalDoc) => void }) {
  const { t } = useTranslation("legal");
  return (
    <nav className="mode-switch legal-switch" aria-label={t("switchLabel")}>
      <span className="mode-pill" aria-hidden="true" style={{ transform: `translateX(calc(${DOCS.indexOf(doc)} * (100% + 5px)))` }} />
      {DOCS.map((each) => (
        <a
          key={each}
          href={`/${each}`}
          aria-current={each === doc ? "page" : undefined}
          onClick={(event) => {
            if (!plain(event)) return;
            event.preventDefault();
            onPick(each);
          }}
        >
          {t(`tabs.${each}`)}
        </a>
      ))}
    </nav>
  );
}

export function LegalSummary({ doc }: { doc: LegalDoc }) {
  const { t, words, summary } = useLegalText(doc);
  return (
    <>
      <div className="legal-draft" role="note">
        <Alert size={18} />
        <p>
          <strong>{t("draftTitle")}.</strong> {t("draftBody", words)}
        </p>
      </div>
      <section className="legal-short" aria-label={t("inShort")}>
        <h2>{t("inShort")}</h2>
        <ul>
          {summary.map((point) => (
            <li key={point}>
              <span className="legal-tick" aria-hidden="true">
                <CheckMark size={12} />
              </span>
              {point}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function BlockView({ block }: { block: Block }) {
  const { t } = useTranslation("legal");
  if (block.p) return <p>{block.p}</p>;
  if (block.list)
    return (
      <ul className="legal-list">
        {block.list.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
  if (block.rows)
    return (
      <dl className="legal-rows">
        {block.rows.map(({ name, text }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    );
  return (
    <p className="legal-gap">
      <strong>{t("gapLabel")}</strong>
      {block.gap}
    </p>
  );
}

/** The document's sections. `anchors` gives each an address, on the page only. */
export function LegalSections({ doc, anchors = false }: { doc: LegalDoc; anchors?: boolean }) {
  const { sections } = useLegalText(doc);
  return (
    <>
      {sections.map((section, index) => (
        <section key={section.id} id={anchors ? section.id : undefined} className="legal-section" aria-label={section.title}>
          <h2>
            <span className="legal-number" aria-hidden="true">
              {index + 1}
            </span>
            {section.title}
          </h2>
          {section.blocks.map((block, at) => (
            <BlockView key={at} block={block} />
          ))}
        </section>
      ))}
    </>
  );
}

/* ------------------------------------------------------ from a form */

/**
 * A sentence of the sign-up forms with "terms" and "privacy notice" as links.
 * They are real links, so they open in a new tab when asked to; a plain click
 * opens the dialog instead, and never reaches a checkbox the words belong to.
 */
export function LegalText({ text, onOpen }: { text: "agree" | "byCreating"; onOpen: (doc: LegalDoc) => void }) {
  const { t } = useTranslation("legal");
  const link = (doc: LegalDoc) => (
    <a
      className="legal-link"
      href={`/${doc}`}
      aria-haspopup="dialog"
      onClick={(event) => {
        event.stopPropagation();
        if (!plain(event)) return;
        event.preventDefault();
        onOpen(doc);
      }}
    />
  );
  return (
    <Trans
      t={t}
      ns="legal"
      i18nKey={text}
      values={{ hospital: TENANT.name }}
      components={{ terms: link("terms"), privacy: link("privacy") }}
    />
  );
}

/**
 * The dialog over a form. Which document is open is kept in the history entry,
 * so a phone's Back closes the sheet rather than leaving the half-filled form.
 */
export function useLegal(): { open: (doc: LegalDoc) => void; dialog: ReactNode } {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as { legal?: LegalDoc } | null;
  const shown = state?.legal;
  const go = (doc: LegalDoc, replace: boolean) =>
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace, state: { ...state, legal: doc } });
  return {
    open: (doc) => void go(doc, false),
    dialog: shown ? <LegalDialog doc={shown} onPick={(doc) => void go(doc, true)} onClose={() => void navigate(-1)} /> : null,
  };
}

function LegalDialog({ doc, onPick, onClose }: { doc: LegalDoc; onPick: (doc: LegalDoc) => void; onClose: () => void }) {
  const { t, title, meta, language } = useLegalText(doc);
  const dialog = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Two quick taps must not go back twice, out of the form.
  const closing = useRef(false);
  const leave = () => {
    if (closing.current) return;
    closing.current = true;
    close.current();
  };
  const leaving = useRef(leave);
  leaving.current = leave;
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    closing.current = false;
    scroller.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") return leaving.current();
      if (event.key !== "Tab" || !dialog.current) return;
      // Tab stays inside while the form is covered.
      const stops = [...dialog.current.querySelectorAll<HTMLElement>('a[href], button, [tabindex="0"]')];
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = document.activeElement;
      if (event.shiftKey && at === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && at === last) {
        event.preventDefault();
        first?.focus();
      } else if (!dialog.current.contains(at)) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus({ preventScroll: true });
    };
  }, [opener]);

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [doc]);

  return createPortal(
    <div className="scrim" onClick={leave}>
      <div
        ref={dialog}
        className="dialog move-dialog legal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="legal-dialog-bar">
          <LegalSwitch doc={doc} onPick={onPick} />
          <button type="button" className="icon-button" aria-label="Close" onClick={leave}>
            <Close size={18} />
          </button>
        </div>
        <div ref={scroller} className="move-scroll legal-body" tabIndex={0} role="region" aria-labelledby="legal-title" lang={language}>
          <div key={doc} className="legal-turn">
            <h2 id="legal-title" className="legal-dialog-title">
              {title}
            </h2>
            <p className="legal-meta">{meta}</p>
            <LegalSummary doc={doc} />
            <LegalSections doc={doc} />
          </div>
        </div>
        <div className="dialog-actions move-actions">
          <a className="outline-button" href={`/${doc}`} target="_blank" rel="noopener">
            {t("fullPage")} <ArrowUpRight size={15} />
            <span className="visually-hidden">{t("newTab")}</span>
          </a>
          <Button onClick={leave}>{t("done")}</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
