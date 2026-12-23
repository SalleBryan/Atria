/**
 * The public Terms and Privacy notice pages, /terms and /privacy: two views
 * of one layout. Open to anyone, signed in or not, because a person has to be
 * able to read them before they agree and from a link someone sent them.
 * The logo leads home: the front page, or a signed-in person's dashboard.
 */

import { useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { type LegalDoc, LegalSections, LegalSummary, LegalSwitch, useLegalText } from "../components/Legal";
import { ArrowUpRight, Pulse } from "../components/icons";
import { TENANT } from "../tenant";

export function LegalPage({ doc }: { doc: LegalDoc }) {
  const { t, title, lede, meta, language, sections } = useLegalText(doc);
  const navigate = useNavigate();
  const { hash } = useLocation();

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
      <span className="orb orb-form-top" aria-hidden="true" />
      <header className="legal-bar">
        <Link className="landing-logo legal-logo" to="/" aria-label={t("home")}>
          <span className="logo-mark">
            <Pulse size={21} />
          </span>
          <span className="landing-wordmark">ATRIA</span>
        </Link>
        <Link className="outline-button" to="/">
          {t("home")} <ArrowUpRight size={15} />
        </Link>
      </header>
      <main className="legal-main">
        <LegalSwitch doc={doc} onPick={(next) => void navigate(`/${next}`)} />
        <div key={doc} className="legal-columns legal-turn">
          <div className="legal-head">
            <h1>{title}</h1>
            <p className="legal-lede">{lede}</p>
            <p className="legal-meta">
              {TENANT.name}. {meta}
            </p>
            <LegalSummary doc={doc} />
          </div>
          <nav className="legal-contents" aria-label={t("contents")}>
            <p>{t("contents")}</p>
            <ol>
              {sections.map((section) => (
                <li key={section.id}>
                  <Link to={`#${section.id}`}>{section.title}</Link>
                </li>
              ))}
            </ol>
          </nav>
          <article className="legal-article">
            <LegalSections doc={doc} anchors />
          </article>
        </div>
      </main>
    </div>
  );
}
