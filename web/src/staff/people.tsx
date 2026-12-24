/**
 * What Patients and Staff accounts share: the head of the page, the face on a
 * card, the sheet a form opens in, and what a list that could not be read says.
 */

import { type ComponentType, type FocusEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";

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

/**
 * Puts the cursor inside something that has just opened, and gives it back to
 * where it was once that has really closed.
 */
export function useFocusInside(box: RefObject<HTMLElement | null>, first: string) {
  const before = useRef<HTMLElement | null>(null);
  useEffect(() => {
    before.current ??= document.activeElement as HTMLElement | null;
    (box.current?.querySelector<HTMLElement>(first) ?? box.current)?.focus();
    return () => {
      requestAnimationFrame(() => !box.current && before.current?.focus?.());
    };
  }, [box, first]);
}

/**
 * A form over the page: from the foot of a phone, in the middle of a wider
 * screen. It scrolls between a head and a foot that stay in view.
 */
export function Sheet({
  title,
  lede,
  icon: IconComponent,
  done = false,
  onClose,
  held = false,
  top,
  foot,
  children,
}: {
  title: string;
  lede?: string;
  icon: Icon;
  /** The work is finished: the icon says so. */
  done?: boolean;
  onClose: () => void;
  /** Not to be closed by a stray press: something is under way, or shown only once. */
  held?: boolean;
  /** Under the title, such as how far along a form is. */
  top?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation("people");
  const id = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useFocusInside(sheet, "input:not([type=file])");
  useEffect(() => {
    if (held) return;
    const onKey = (event: KeyboardEvent) => {
      // A menu opened from the sheet closes first.
      if (event.key === "Escape" && !document.querySelector(".menu-layer:not(.menu-layer-passive)")) close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [held]);

  return createPortal(
    <div className="scrim" onClick={() => !held && onClose()}>
      <div
        ref={sheet}
        className="people-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="people-sheet-head">
          <span className={`people-sheet-icon${done ? " people-sheet-done" : ""}`} aria-hidden="true">
            {done ? <CheckMark size={22} /> : <IconComponent size={22} />}
          </span>
          <span>
            <h2 id={id}>{title}</h2>
            {lede && <p>{lede}</p>}
          </span>
          {!held && (
            <RippleButton className="icon-button" aria-label={t("close")} onClick={onClose}>
              <Close size={19} />
            </RippleButton>
          )}
        </header>
        {top}
        <div className="people-sheet-body">{children}</div>
        {foot && <footer className="people-sheet-foot">{foot}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/** Something shown once, to be passed on: with a button that copies it. */
export function Secret({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const { t } = useTranslation("people");
  const [copied, setCopied] = useState(false);
  return (
    <div className="people-secret">
      <span>{label}</span>
      <b className={mono ? "people-mono" : undefined}>{value}</b>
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

/** The sheet's main button, which says what it is doing while it does it. */
export function Go({
  text,
  busyText,
  busy = false,
  disabled = false,
  form,
  onClick,
}: {
  text: string;
  busyText?: string;
  busy?: boolean;
  disabled?: boolean;
  /** Submits this form rather than being pressed. */
  form?: string;
  onClick?: () => void;
}) {
  return (
    <RippleButton
      type={form ? "submit" : "button"}
      form={form}
      className="people-go"
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onClick={onClick}
    >
      {busy && <LoadingIndicator size={20} label={busyText ?? text} />}
      {busy ? (busyText ?? text) : text}
    </RippleButton>
  );
}

/**
 * A field says what is wrong once it has been left, and stops as soon as it is
 * right. A refused submit points at every wrong field, shakes, and puts the
 * cursor in the first.
 */
export function useTouched<Name extends string>() {
  const [left, setLeft] = useState<ReadonlySet<Name>>(new Set());
  const form = useRef<HTMLFormElement>(null);
  return {
    form,
    /** What to say about a field now, if anything. */
    said: (name: Name, wrong: string | null) => (wrong && left.has(name) ? wrong : undefined),
    /** Goes on the field, or around one that has several parts. */
    leaving: (name: Name) => ({
      onBlur: (event: FocusEvent<HTMLElement>) => {
        const next = event.relatedTarget as HTMLElement | null;
        // Its own country list or calendar is still the field.
        if (event.currentTarget.contains(next) || next?.closest(".menu-layer")) return;
        setLeft((now) => new Set(now).add(name));
      },
    }),
    refuse: (names: Name[]) => {
      setLeft((now) => new Set([...now, ...names]));
      navigator.vibrate?.([30, 40, 30]);
      requestAnimationFrame(() => {
        const box = form.current;
        if (!box) return;
        box.classList.remove("input-nudge");
        void box.offsetWidth; // restart the animation
        box.classList.add("input-nudge");
        box.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      });
    },
  };
}

/** Why something failed, as a sentence; the API's own words where it gave some. */
export const reasonOf = (caught: unknown, otherwise: string) =>
  sentence(caught instanceof Error && caught.message.trim() ? caught.message : otherwise);
