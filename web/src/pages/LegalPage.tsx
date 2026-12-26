/**
 * The public Terms and Privacy notice pages, /terms and /privacy: two views
 * of one layout. Open to anyone, signed in or not, because a person has to be
 * able to read them before they agree and from a link someone sent them.
 * The logo leads home: the front page, or a signed-in person's dashboard.
 *
 * A laptop shows the parts, the text and the short version side by side. A
 * tablet keeps the short version beside a list of parts that open, and a
 * phone puts one under the other.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { Pulse } from "../components/icons";
import { type LegalDoc, LegalDraft, LegalSections, LegalSummary, LegalSwitch, useLegalText } from "../components/Legal";
import { useTier } from "../layout/fit";
import { TENANT } from "../tenant";

/** How far down the window a part's title is when it counts as the one being read. */
const READING_LINE = 180;

/** The part being read, for the list beside the text. */
function useReading(ids: string[], on: boolean): string | undefined {
  const [at, setAt] = useState(ids[0]);
  const all = ids.join(" ");
  useEffect(() => {
    if (!on) return;
    const parts = all.split(" ");
    const look = () => {
      const page = document.documentElement;
      const atEnd = page.scrollTop > 0 && page.scrollTop + window.innerHeight >= page.scrollHeight - 2;
      const passed = parts.filter((id) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= READING_LINE);
      setAt(atEnd ? parts.at(-1) : (passed.at(-1) ?? parts[0]));
    };
    look();
    window.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => {
      window.removeEventListener("scroll", look);
      window.removeEventListener("resize", look);
    };
  }, [all, on]);
  return at;
}

export function LegalPage({ doc }: { doc: LegalDoc }) {
  const { t, title, lede, meta, language, onlyEnglish, sections } = useLegalText(doc);
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const tier = useTier();
  const wide = tier === "desktop";
  const reading = useReading(
    sections.map((section) => section.id),
    wide,
  );

  useEffect(() => {
    const before = document.title;
    document.title = `${title} · Atria`;
    return () => {
      document.title = before;
    };
  }, [title]);

  // A link to one part, such as /privacy#rights: the browser looked for it
  // before the page was drawn, so go there now. Otherwise start at the top.
  useEffect(() => {
    const part = hash ? document.getElementById(hash.slice(1)) : null;
    if (part) part.scrollIntoView?.();
    else window.scrollTo({ top: 0, behavior: "instant" });
  }, [doc, hash]);

  return (
    <div className="legal-page" lang={language}>
      <header className="legal-bar">
        <Link className="entry-logo" to="/" aria-label={t("home")}>
          <span className="entry-mark">
            <Pulse size={22} />
          </span>
          <span>ATRIA</span>
        </Link>
        <LegalSwitch doc={doc} onPick={(next) => void navigate(`/${next}`)} />
        <Link className="entry-staff" to="/">
          {t("home")}
        </Link>
      </header>
      <main key={doc} className={`legal-main${hash ? "" : " legal-turn"}`}>
        <div className="legal-head">
          <h1>{title}</h1>
          <p className="legal-lede">{lede}</p>
          <p className="legal-meta">
            {TENANT.name}. {meta}
          </p>
          {onlyEnglish && (
            <p className="legal-meta" lang={i18n.language}>
              {onlyEnglish}
            </p>
          )}
          {wide && <LegalDraft />}
        </div>
        <aside className="legal-aside">
          <LegalSummary doc={doc} />
          {!wide && <LegalDraft folded />}
        </aside>
        {wide && (
          <nav className="legal-contents" aria-label={t("contents")}>
            <p>{t("contents")}</p>
            <ol>
              {sections.map((section) => (
                <li key={section.id}>
                  <Link to={`#${section.id}`} aria-current={section.id === reading ? "location" : undefined}>
                    {section.title}
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <article className="legal-article">
          <LegalSections doc={doc} anchors folded={!wide} at={hash.slice(1)} first={tier === "tablet" ? sections[0]?.id : undefined} />
        </article>
      </main>
    </div>
  );
}
