/**
 * The one pop-up of the product: a question or a short form over the page,
 * and the button that answers it.
 */

import { type ComponentType, type ReactNode, type RefObject, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { RippleButton } from "./controls";
import { CheckMark, Close } from "./icons";
import { LoadingIndicator } from "./LoadingIndicator";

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
  focus = "input:not([type=file])",
  className = "",
  children,
}: {
  title: string;
  lede?: ReactNode;
  icon: ComponentType<{ size?: number }>;
  /** The work is finished: the icon says so. */
  done?: boolean;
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
