/**
 * The pieces every section of Hospital settings is made of: a row that says
 * what a setting is beside its control, Material's switch, the dialog a unit,
 * a visit type, a form or a fee is changed in, and how amounts and spans read.
 */

import { type FormEvent, type ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { RippleButton } from "../components/controls";
import { Check, Close, Plus } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import type { PickerOption } from "../components/Pickers";
import { intlOf } from "./reportView";

/** One setting: what it is and why, and its control. */
export function Row({ title, help, children }: { title: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-row">
      <span className="set-row-title">{title}</span>
      <div className="set-row-control">{children}</div>
      {help && <span className="set-row-help">{help}</span>}
    </div>
  );
}

/** A group of rows on one white surface, as on Account. */
export function Group({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="set-group" aria-labelledby={title ? id : undefined}>
      {title && <h3 id={id}>{title}</h3>}
      {note && <p className="set-group-note">{note}</p>}
      <div className="account-group">{children}</div>
    </section>
  );
}

/** Material's switch: the handle grows and carries a check when it is on. */
export function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="set-switch"
      disabled={disabled}
      onClick={() => onChange?.(!checked)}
    >
      <span className="set-switch-track" aria-hidden="true">
        <span className="set-switch-handle">
          <Check size={14} />
        </span>
      </span>
    </button>
  );
}

export function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <RippleButton className="desk-book" onClick={onClick}>
      <Plus size={18} />
      {children}
    </RippleButton>
  );
}

/** Which unit, type, form or fee is open for changes: in the address, so Back closes it and a link can open it. */
export function useEditing(): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("edit", id);
    else next.delete("edit");
    setParams(next, { replace: !id });
  };
  return [params.get("edit"), open];
}

export interface DialogProps {
  title: string;
  lede: string;
  icon: ReactNode;
  busy: boolean;
  onClose: () => void;
  formId: string;
  submit: (event: FormEvent) => void;
  submitLabel: string;
  canSubmit: boolean;
  children: ReactNode;
}

export function Dialog({ title, lede, icon, busy, onClose, formId, submit, submitLabel, canSubmit, children }: DialogProps) {
  const { t } = useTranslation("settings");
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = busy ? () => {} : onClose;
  useEffect(() => {
    box.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      // A menu open over the dialog takes Escape for itself.
      if (event.key === "Escape" && !document.querySelector(".menu-layer")) close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return createPortal(
    <div className="scrim" onClick={() => close.current()}>
      <div
        ref={box}
        tabIndex={-1}
        className="dialog staff-dialog move-dialog settings-dialog set-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${formId}-title`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="move-scroll">
          <button type="button" className="icon-button dialog-close" aria-label={t("common:close")} onClick={onClose} disabled={busy}>
            <Close size={18} />
          </button>
          <span className="dialog-icon dialog-icon-blue accounts-dialog-icon" aria-hidden="true">
            {icon}
          </span>
          <h2 id={`${formId}-title`}>{title}</h2>
          <p className="dialog-lede">{lede}</p>
          <form id={formId} className="settings-dialog-form" onSubmit={submit}>
            {children}
          </form>
        </div>
        <div className="dialog-actions move-actions">
          <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
            {t("cancel")}
          </button>
          <button type="submit" form={formId} className="staff-primary" disabled={busy || !canSubmit} aria-busy={busy || undefined}>
            {busy ? <LoadingIndicator size={20} label={t("saving")} /> : null}
            {busy ? t("saving") : submitLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** One of a few, side by side: Material's connected buttons. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (id: T) => void;
}) {
  return (
    <div className="set-segments" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <RippleButton
          key={option.id}
          role="radio"
          aria-checked={value === option.id}
          className={value === option.id ? "set-segment-on" : ""}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </RippleButton>
      ))}
    </div>
  );
}

export const choices = (values: readonly number[], label: (n: number) => string): PickerOption[] =>
  values.map((n) => ({ id: String(n), label: label(n) }));

/** Spans and amounts as this language writes them. */
export function useWords() {
  const { t, i18n } = useTranslation("settings");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const number = (n: number) => new Intl.NumberFormat(intlOf(lng)).format(n);
  const hours = (n: number) => t("span.hours", { count: n });
  return {
    money: (amount: number, currency: string) => `${number(amount)} ${currency}`,
    hours,
    /** 40 min, 1 hour, 1 h 30 min. */
    minutes: (n: number) =>
      n < 60 ? t("span.minutes", { n }) : n % 60 ? t("span.hoursMinutes", { hours: Math.floor(n / 60), minutes: n % 60 }) : hours(n / 60),
    /** 30 min, 2 hours, 1 day. */
    ahead: (n: number) => (n < 60 ? t("span.minutes", { n }) : n < 1440 ? hours(n / 60) : t("span.days", { count: n / 1440 })),
    date: (day: string) =>
      new Intl.DateTimeFormat(intlOf(lng), { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${day}T12:00:00Z`)),
  };
}
