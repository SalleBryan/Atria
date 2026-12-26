/**
 * The terms and the privacy notice (FR-PRV-01), wherever they are read: the
 * public pages (pages/LegalPage.tsx) and the sheet the sign-up forms open
 * over themselves, so reading them never costs a person what they typed.
 *
 * Every word is data, in src/i18n/locales/<language>/legal.json, so the
 * hospital and a lawyer can review it and a translator can follow it. A
 * passage nobody has settled yet is a `gap` there, and is shown as one.
 */

import { type MouseEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import "../i18n";
import { TENANT } from "../tenant";
import { Alert, ArrowUpRight, CheckMark, ChevronRight, Clipboard } from "./icons";
import { Go, Sheet } from "./Sheet";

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
  const { t, i18n } = useTranslation("legal");
  const words = { hospital: TENANT.name };
  // The language the text is really in: English where a translation is missing.
  const language = t("language");
  const date = new Date(`${t(`${doc}.date`)}T12:00:00Z`);
  return {
    t,
    words,
    language,
    /** Said in the reader's language when the text is not in it. */
    onlyEnglish: i18n.language.startsWith(language) ? undefined : t("onlyEnglish"),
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

/** The Terms and Privacy notice switch, the same tabs as My visits. */
export function LegalSwitch({ doc, onPick }: { doc: LegalDoc; onPick: (doc: LegalDoc) => void }) {
  const { t } = useTranslation("legal");
  return (
    <nav className="visit-tabs legal-switch" aria-label={t("switchLabel")}>
      <span className="visit-tabs-pill" aria-hidden="true" data-at={doc} />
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

/** Nobody has approved the text yet. Where room is short, the reasons are one press away. */
export function LegalDraft({ folded = false }: { folded?: boolean }) {
  const { t } = useTranslation("legal");
  const body = t("draftBody", { hospital: TENANT.name });
  return (
    <div className="legal-draft" role="note">
      {folded ? (
        <details>
          <summary>
            <Alert size={18} />
            <strong>{t("draftTitle")}</strong>
            <ChevronRight size={18} />
          </summary>
          <p>{body}</p>
        </details>
      ) : (
        <>
          <Alert size={18} />
          <p>
            <strong>{t("draftTitle")}.</strong> {body}
          </p>
        </>
      )}
    </div>
  );
}

export function LegalSummary({ doc }: { doc: LegalDoc }) {
  const { t, summary } = useLegalText(doc);
  return (
    <section className="legal-short" aria-label={t("inShort")}>
      <h2>{t("inShort")}</h2>
      <ul>
        {summary.map((point) => (
          <li key={point}>
            <span className="legal-tick" aria-hidden="true">
              <CheckMark size={13} />
            </span>
            {point}
          </li>
        ))}
      </ul>
    </section>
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

/**
 * The document's sections: read straight down on a laptop; elsewhere each is a
 * card that opens, so the list of them is the table of contents. `anchors`
 * gives each an address, on the page only, and `at` is the one asked for.
 */
export function LegalSections({
  doc,
  anchors = false,
  folded = false,
  at,
  first,
}: {
  doc: LegalDoc;
  anchors?: boolean;
  folded?: boolean;
  at?: string;
  /** Open from the start, where there is room for it. */
  first?: string;
}) {
  const { sections } = useLegalText(doc);
  return (
    <>
      {sections.map((section) => {
        const text = section.blocks.map((block, index) => <BlockView key={index} block={block} />);
        const id = anchors ? section.id : undefined;
        return folded ? (
          <details
            key={section.id}
            id={id}
            className={`legal-card${section.id === at ? " legal-card-asked" : ""}`}
            open={[at, first].includes(section.id) || undefined}
          >
            <summary>
              <h2>{section.title}</h2>
              <ChevronRight size={20} />
            </summary>
            <div className="legal-text">{text}</div>
          </details>
        ) : (
          <section key={section.id} id={id} className="legal-section legal-text" aria-label={section.title}>
            <h2>{section.title}</h2>
            {text}
          </section>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------ from a form */

/**
 * A sentence of the sign-up forms with "terms" and "privacy notice" as links.
 * They are real links, so they open in a new tab when asked to; a plain click
 * opens the sheet instead, and never reaches a checkbox the words belong to.
 */
export function LegalText({ onOpen }: { onOpen: (doc: LegalDoc) => void }) {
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
      i18nKey="agree"
      values={{ hospital: TENANT.name }}
      components={{ terms: link("terms"), privacy: link("privacy") }}
    />
  );
}

/**
 * The sheet over a form. Which document is open is kept in the history entry,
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
  const { t, title, meta, language, onlyEnglish } = useLegalText(doc);
  const text = useRef<HTMLDivElement>(null);
  // Two quick taps must not go back twice, out of the form.
  const closing = useRef(false);
  const leave = () => {
    if (closing.current) return;
    closing.current = true;
    onClose();
  };

  useLayoutEffect(() => {
    if (text.current?.parentElement) text.current.parentElement.scrollTop = 0;
  }, [doc]);

  return (
    <Sheet
      className="legal-sheet"
      icon={Clipboard}
      title={title}
      lede={onlyEnglish ? `${meta}. ${onlyEnglish}` : meta}
      focus=".legal-read"
      onClose={leave}
      top={<LegalSwitch doc={doc} onPick={onPick} />}
      foot={
        <>
          <a className="people-pill" href={`/${doc}`} target="_blank" rel="noopener">
            {t("fullPage")} <ArrowUpRight size={15} />
            <span className="visually-hidden">{t("newTab")}</span>
          </a>
          <Go text={t("done")} onClick={leave} />
        </>
      }
    >
      {/* Takes the cursor, so the arrow keys scroll the text. */}
      <div key={doc} ref={text} className="legal-read legal-turn" tabIndex={-1} lang={language}>
        <LegalSummary doc={doc} />
        <LegalDraft folded />
        <LegalSections doc={doc} folded />
      </div>
    </Sheet>
  );
}
