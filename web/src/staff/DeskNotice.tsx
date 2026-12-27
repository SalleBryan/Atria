/**
 * The privacy notice read aloud at the desk (FR-PRV-01, ADR 0044). Somebody
 * registered here never sees the sign-up form, so a colleague reads them a
 * short version in the language they know best, and records what they say.
 *
 * The words read out are data, in src/i18n/locales/<language>/deskNotice.json.
 * All three languages are here from the start: the desk may work in English
 * and read in Pidgin, with somebody waiting.
 */

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiError } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { CheckMark, Shield, Undo } from "../components/icons";
import { RowActions } from "../components/RowActions";
import { Go, Sheet } from "../components/Sheet";
import { Tabs } from "../components/Tabs";
import { isLanguage, type Language, LANGUAGES } from "../i18n";
import en from "../i18n/locales/en/deskNotice.json";
import fr from "../i18n/locales/fr/deskNotice.json";
import pcm from "../i18n/locales/pcm/deskNotice.json";
import { shownDateIn } from "../patient/EditDetails";
import { TENANT } from "../tenant";
import { reasonOf, useTouched } from "./people";

const WORDS: Record<Language, typeof en> = { en: { ...en }, fr: { ...fr, _review: "" }, pcm: { ...pcm } };

export type Said = "AGREED" | "REFUSED" | "LATER";

/** What the record keeps of it; null when nobody has read it to them yet. */
export interface NoticeStanding {
  answer: "AGREED" | "REFUSED";
  how: "DESK" | "ONLINE" | "GUARDIAN";
  at: string;
  language?: string | null;
  answeredBy?: "PATIENT" | "GUARDIAN";
  askedBy?: string | null;
}

/** What goes to the service with an answer: the words read, and in what language. */
export const answered = (answer: "AGREED" | "REFUSED", language: Language) => ({ answer, language, version: WORDS[language].version });

/** The language to read in, starting with the one the desk works in. */
export function useReading(): [Language, (language: Language) => void] {
  const { i18n } = useTranslation();
  const reading = i18n.resolvedLanguage ?? i18n.language;
  return useState<Language>(isLanguage(reading) ? reading : "en");
}

/** The words, and what the person says to them. */
export function NoticeToRead({
  child,
  language,
  onLanguage,
  options,
  said,
  onSaid,
  wrong,
  children,
}: {
  /** Under age: read to the parent or guardian who came along. */
  child: boolean;
  language: Language;
  onLanguage: (language: Language) => void;
  options: readonly Said[];
  said: Said | null;
  onSaid: (said: Said) => void;
  wrong?: string;
  /** What the answer means, once there is one. */
  children?: ReactNode;
}) {
  const { t } = useTranslation(["patients", "common"]);
  const words = WORDS[language];
  const box = useRef<HTMLDivElement>(null);
  // The reader starts at the first word, whatever was scrolled before.
  useEffect(() => {
    if (box.current?.parentElement?.parentElement) box.current.parentElement.parentElement.scrollTop = 0;
  }, [language]);
  return (
    <>
      <div ref={box} className="notice-read">
        <Tabs
          label={t("notice.languages")}
          options={LANGUAGES.map((id) => ({ id, label: t(`common:languages.${id}`) }))}
          value={language}
          onChange={onLanguage}
        />
        <div className="notice-words" lang={language} tabIndex={-1}>
          {(child ? words.child : words.own).map((line) => (
            <p key={line}>{line.replace("{{hospital}}", TENANT.name)}</p>
          ))}
          <p className="notice-ask">{child ? words.childAsk : words.ownAsk}</p>
        </div>
      </div>
      <p className="people-note notice-draft">
        <Shield size={18} />
        {t("notice.draft")}
      </p>
      {/* Stays in sight while the words are scrolled. */}
      <div className="visit-why notice-answer">
        <h3 id="notice-said">{t("notice.ask")}</h3>
        <div
          className="visit-reasons"
          role="radiogroup"
          aria-labelledby="notice-said"
          aria-invalid={Boolean(wrong) || undefined}
          tabIndex={-1}
        >
          {options.map((option) => (
            <RippleButton
              key={option}
              role="radio"
              aria-checked={said === option}
              className={said === option ? "visit-reason-on" : undefined}
              onClick={() => onSaid(option)}
            >
              {t(`notice.${{ AGREED: "yes", REFUSED: "no", LATER: "later" }[option]}`)}
            </RippleButton>
          ))}
        </div>
        {wrong && (
          <p className="field-error" role="alert">
            {wrong}
          </p>
        )}
        {children && (
          <div key={said} className="notice-means" aria-live="polite">
            {children}
          </div>
        )}
      </div>
    </>
  );
}

/** Read to somebody already on the register: imported, urgent when they came, or asked again. */
function NoticeSheet({
  id,
  name,
  child,
  onClose,
  onDone,
}: {
  id: string;
  name: string;
  child: boolean;
  onClose: () => void;
  onDone: (said: string) => void;
}) {
  const { t } = useTranslation(["patients", "people"]);
  const [language, setLanguage] = useReading();
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const fields = useTouched<"said">();
  const missing = said ? null : t("notice.missing");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!said || said === "LATER") return fields.refuse(["said"]);
    setBusy(true);
    setFailure(null);
    try {
      await api(`/patients/${encodeURIComponent(id)}/privacy-notice`, { method: "PUT", json: answered(said, language) });
      onDone(t(said === "AGREED" ? "notice.saidYes" : "notice.saidNo", { name }));
    } catch (caught) {
      const rule = caught instanceof ApiError ? (caught.detail as { rule?: string } | undefined)?.rule : undefined;
      setFailure(
        rule === "AGREED_ALREADY" ? t("notice.gone") : t("people:nothingSaved", { reason: reasonOf(caught, t("people:unknown")) }),
      );
      setBusy(false);
    }
  }

  return (
    <Sheet
      className="notice-sheet"
      title={t(child ? "notice.readChild" : "notice.readTo", { name })}
      lede={t("notice.aloud")}
      icon={Shield}
      held={busy}
      focus=".notice-words"
      onClose={onClose}
      foot={<Go form="notice-form" busy={busy} text={t("notice.save")} busyText={t("people:saving")} />}
    >
      <form id="notice-form" ref={fields.form} className="people-form" noValidate onSubmit={(event) => void save(event)}>
        <NoticeToRead
          child={child}
          language={language}
          onLanguage={setLanguage}
          options={["AGREED", "REFUSED"]}
          said={said}
          onSaid={setSaid}
          wrong={fields.said("said", missing)}
        >
          {said === "REFUSED" && <Notice tone="info">{t("notice.noLater")}</Notice>}
        </NoticeToRead>
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}

/** Where the notice stands, on a patient's record: what is left to do, or who agreed and when. */
export function NoticePart({
  id,
  name,
  child,
  standing,
  keeps,
  onChanged,
}: {
  id: string;
  name: string;
  child: boolean;
  standing: NoticeStanding | null;
  /** Whether this colleague may read it out; everybody else only sees where it stands. */
  keeps: boolean;
  onChanged: (said: string) => void;
}) {
  const { t, i18n } = useTranslation("patients");
  const [reading, setReading] = useState(false);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const agreed = standing?.answer === "AGREED";
  const date = standing ? shownDateIn(standing.at.slice(0, 10), lng) : "";
  const about = !standing
    ? t(keeps ? "notice.waitingBody" : "notice.waitingRead")
    : standing.how === "ONLINE"
      ? t("notice.online", { date })
      : standing.how === "GUARDIAN"
        ? t("notice.guardian", { date })
        : standing.askedBy
          ? t("notice.by", { date, name: standing.askedBy })
          : t("notice.on", { date });
  return (
    <section className="family" aria-label={t("notice.title")}>
      <article className={`person family-card${agreed ? "" : " notice-open"}`}>
        <span className="person-text">
          <b>
            {agreed && <CheckMark size={15} />}
            {t(standing ? (agreed ? "notice.agreed" : "notice.refused") : "notice.waiting")}
          </b>
          <span>{about}</span>
          {standing && !agreed && <span>{t("notice.refusedDo")}</span>}
        </span>
        {keeps && !agreed && (
          <RippleButton className="people-pill" onClick={() => setReading(true)}>
            {t(standing ? "notice.again" : "notice.read")}
          </RippleButton>
        )}
        {keeps && agreed && standing.how === "DESK" && (
          <RowActions
            label={t("notice.more")}
            title={t("notice.title")}
            actions={[{ key: "again", label: t("notice.changed"), icon: Undo, pick: () => setReading(true) }]}
          />
        )}
      </article>
      {reading && (
        <NoticeSheet
          id={id}
          name={name}
          child={child}
          onClose={() => setReading(false)}
          onDone={(said) => {
            setReading(false);
            onChanged(said);
          }}
        />
      )}
    </section>
  );
}
