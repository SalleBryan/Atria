/**
 * The one pop-up of the product: a question or a short form over the page,
 * and the button that answers it.
 */

import { type ComponentType, type ReactNode, type RefObject, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { Notice, RippleButton } from "./controls";
import { CheckMark, Close } from "./icons";
import { LoadingIndicator } from "./LoadingIndicator";

/**
 * Puts the cursor inside something that has just opened, and gives it back to
 * where it was once that has really closed. The page stays where it is: what
 * was pressed may have sent it somewhere.
 */
function useFocusInside(box: RefObject<HTMLElement | null>, first: string) {
  const before = useRef<HTMLElement | null>(null);
  useEffect(() => {
    before.current ??= document.activeElement as HTMLElement | null;
    (box.current?.querySelector<HTMLElement>(first) ?? box.current)?.focus();
    return () => {
      requestAnimationFrame(() => !box.current && before.current?.focus?.({ preventScroll: true }));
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
  grave = false,
  onClose,
  held = false,
  top,
  foot,
  focus = "input:not([type=file])",
  className = "",
  children,
}: {
  title: string;
  lede?: ReactNode;
  icon: ComponentType<{ size?: number }>;
  /** The work is finished: the icon says so. */
  done?: boolean;
  /** It takes something away: the icon warns, and a screen reader is told at once. */
  grave?: boolean;
  onClose: () => void;
  /** Not to be closed by a stray press: something is under way, or shown only once. */
  held?: boolean;
  /** Under the title, such as how far along a form is. */
  top?: ReactNode;
  foot?: ReactNode;
  /** What takes the cursor when it opens: the first field, or the safe answer to a question. */
  focus?: string;
  className?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation("people");
  const id = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useFocusInside(sheet, focus);
  useEffect(() => {
    // Tab goes round inside, unless a menu opened from the sheet has it.
    const onTab = (event: KeyboardEvent) => {
      const box = sheet.current;
      if (event.key !== "Tab" || !box?.contains(document.activeElement)) return;
      const stops = [...box.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, [tabindex='0']")].filter(
        (stop) => stop.tabIndex >= 0 && !stop.matches(":disabled") && stop.getClientRects().length > 0,
      );
      const [from, to] = event.shiftKey ? [stops[0], stops.at(-1)] : [stops.at(-1), stops[0]];
      if (document.activeElement !== from && !(event.shiftKey && document.activeElement === box)) return;
      event.preventDefault();
      to?.focus();
    };
    window.addEventListener("keydown", onTab);
    return () => window.removeEventListener("keydown", onTab);
  }, []);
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
        className={`people-sheet ${className}`.trim()}
        role={grave ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="people-sheet-head">
          <span className={`people-sheet-icon${done ? " people-sheet-done" : grave ? " people-sheet-grave" : ""}`} aria-hidden="true">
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

/** The sheet's main button, which says what it is doing while it does it. */
export function Go({
  text,
  busyText,
  busy = false,
  disabled = false,
  form,
  danger = false,
  onClick,
}: {
  text: string;
  busyText?: string;
  busy?: boolean;
  disabled?: boolean;
  /** Submits this form rather than being pressed. */
  form?: string;
  /** It cannot be undone. */
  danger?: boolean;
  onClick?: () => void;
}) {
  return (
    <RippleButton
      type={form ? "submit" : "button"}
      form={form}
      className={`people-go${danger ? " people-go-danger" : ""}`}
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
 * One question over the page and its two answers. The safe answer has the
 * cursor when it opens; without `go` there is only a way back.
 */
export function Ask({
  title,
  lede,
  icon,
  danger = false,
  busy,
  failure,
  keep,
  go,
  busyText,
  disabled = false,
  onGo,
  onClose,
  children,
}: {
  title: string;
  lede?: ReactNode;
  icon: ComponentType<{ size?: number }>;
  /** The answer ends something, so the question warns and its button is red. */
  danger?: boolean;
  busy: boolean;
  failure?: string | null;
  /** The answer that changes nothing. */
  keep: string;
  go?: string;
  busyText?: string;
  disabled?: boolean;
  onGo?: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Sheet
      className="ask-sheet"
      title={title}
      lede={lede}
      icon={icon}
      grave={danger}
      held={busy}
      focus="[data-keep]"
      onClose={onClose}
      foot={
        <>
          <RippleButton className="people-pill" data-keep disabled={busy} onClick={onClose}>
            {keep}
          </RippleButton>
          {go && <Go danger={danger} text={go} busyText={busyText} busy={busy} disabled={disabled} onClick={onGo} />}
        </>
      }
    >
      {children}
      {failure && <Notice tone="error">{failure}</Notice>}
    </Sheet>
  );
}
