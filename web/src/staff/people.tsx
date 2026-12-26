/**
 * What Patients and Staff accounts share: the head of the page, the face on a
 * card, the sheet a form opens in, and what a list that could not be read says.
 */

import { type ComponentType, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { ApiError } from "../api/client";
import { RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Check, CheckMark, Clipboard, Close, Plus, Pulse } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { SearchSuggest, type SuggestionGroup } from "../components/SearchSuggest";
import { sentence } from "./labels";

type Icon = ComponentType<{ size?: number }>;

/**
 * The page's name, its search and the one thing to add. On a phone the search
 * is a field of its own under the name, because finding someone is the page.
 */
export function PeopleHead({
  title,
  phone,
  add,
  search,
  children,
}: {
  title: string;
  phone: boolean;
  add?: { text: string; short: string; run: () => void };
  search: ReactNode;
  /** More to do from the head, on wider screens. */
  children?: ReactNode;
}) {
  const button = add && (
    <RippleButton className="desk-book" aria-label={add.text} onClick={add.run}>
      <Plus size={18} />
      {phone ? add.short : add.text}
    </RippleButton>
  );
  if (!phone)
    return (
      <header className="desk-bar">
        <h1>{title}</h1>
        {search}
        {children}
        {button}
      </header>
    );
  return (
    <>
      <header className="care-bar">
        <span className="care-logo" aria-hidden="true">
          <Pulse size={20} />
        </span>
        <span className="care-wordmark">ATRIA</span>
        {button}
      </header>
      <div className="desk-head">
        <h1>{title}</h1>
      </div>
      {search}
    </>
  );
}

/** The platform's search field, with a way to empty it and room for a filter button. */
export function PeopleSearch({
  value,
  onChange,
  label,
  groups = [],
  busy = false,
  focus = false,
  trailing,
}: {
  value: string;
  onChange: (words: string) => void;
  label: string;
  groups?: SuggestionGroup[];
  busy?: boolean;
  /** Ready to type into as the page opens; a phone would raise its keyboard over the list. */
  focus?: boolean;
  trailing?: ReactNode;
}) {
  const { t } = useTranslation("people");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) box.current?.querySelector("input")?.focus();
  }, [focus]);
  return (
    <div className="people-search" ref={box}>
      <SearchSuggest
        className="top-search"
        label={label}
        placeholder={label}
        value={value}
        onChange={onChange}
        groups={groups}
        trailing={
          <>
            {busy && value ? (
              <LoadingIndicator size={20} label={t("search")} />
            ) : (
              value && (
                <button type="button" className="icon-button" aria-label={t("clearSearch")} onClick={() => onChange("")}>
                  <Close size={17} />
                </button>
              )
            )}
            {trailing}
          </>
        }
      />
    </div>
  );
}

/** Someone's initials, which turn into a check mark when they are chosen. */
export function Face({ text, chosen }: { text: string; chosen?: boolean }) {
  return (
    <span className={`unit-face person-face${chosen ? " person-face-on" : ""}`} aria-hidden="true">
      {chosen ? (
        <span className="swap-in">
          <Check size={20} />
        </span>
      ) : (
        text || "?"
      )}
    </span>
  );
}

export function Broken({ icon, title, again }: { icon: Icon; title: string; again: () => void }) {
  const { t } = useTranslation("people");
  return (
    <EmptyState icon={icon} title={title} body={t("brokenBody")}>
      <button type="button" className="account-change" onClick={again}>
        {t("tryAgain")}
      </button>
    </EmptyState>
  );
}

export { Ask, Go, Sheet } from "../components/Sheet";

/** Something shown once, to be passed on: with a button that copies it. */
export function Secret({
  label,
  value,
  shown = value,
  mono,
}: {
  label: string;
  value: string;
  /** How it reads on screen, when that is not how it is copied. */
  shown?: string;
  mono?: boolean;
}) {
  const { t } = useTranslation("people");
  const [copied, setCopied] = useState(false);
  return (
    <div className="people-secret">
      <span>{label}</span>
      <b className={mono ? "people-mono" : undefined}>{shown}</b>
      <RippleButton
        className="people-pill"
        onClick={() =>
          void navigator.clipboard?.writeText(value).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? <CheckMark size={14} /> : <Clipboard size={15} />}
        {copied ? t("secret.copied") : t("secret.copy")}
      </RippleButton>
    </div>
  );
}

export { useTouched } from "../components/useTouched";

/** A rule about accounts that refused a change, in the reader's language; null when it was something else. */
export function accountRefusal(t: TFunction, caught: unknown): string | null {
  const rule = caught instanceof ApiError && (caught.detail as { rule?: string } | undefined)?.rule;
  return rule === "OWN_ACCOUNT" || rule === "LAST_ADMINISTRATOR" ? t(`people:refused.${rule}`) : null;
}

/** Why something failed, as a sentence; the API's own words where it gave some. */
export const reasonOf = (caught: unknown, otherwise: string) =>
  sentence(caught instanceof Error && caught.message.trim() ? caught.message : otherwise);
