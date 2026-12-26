/**
 * The pieces every section of Hospital settings is made of: a row that says
 * what a setting is beside its control, Material's switch, the form a unit,
 * a visit type, a set of questions or a fee is changed in, and how amounts and spans read.
 */

import { type ComponentType, type FormEvent, type ReactNode, type TextareaHTMLAttributes, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { Notice, RippleButton } from "../components/controls";
import { Check, Plus } from "../components/icons";
import { type PickerOption, SelectMenu } from "../components/Pickers";
import { Go, Sheet } from "../components/Sheet";
import type { useTouched } from "../components/useTouched";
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

/** One page of a form: what it asks, and what is wrong with it, by field. */
export interface Part<Name extends string> {
  id: string;
  label: string;
  wrong?: Partial<Record<Name, string | null>>;
  body: ReactNode;
}

/**
 * The form a unit, a visit type, a set of questions or a fee is changed in. A
 * long one comes in parts: one after the other for something new, and any of
 * them at once for something that exists. A refused save goes to the first
 * part with something wrong and points at it.
 */
export function FormSheet<Name extends string>({
  title,
  lede,
  icon,
  fresh = false,
  parts,
  fields,
  busy,
  failure,
  save,
  unchanged = false,
  onSave,
  onClose,
}: {
  title: string;
  lede: string;
  icon: ComponentType<{ size?: number }>;
  /** Something new, asked a part at a time. */
  fresh?: boolean;
  parts: Part<Name>[];
  fields: ReturnType<typeof useTouched<Name>>;
  busy: boolean;
  failure: string | null;
  save: string;
  /** There is nothing to save yet. */
  unchanged?: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(["settings", "people"]);
  const id = useId();
  const [at, setAt] = useState(0);
  const part = parts[at]!;
  const several = parts.length > 1;
  const next = fresh && at < parts.length - 1;
  const wrongIn = (one: Part<Name>) => (Object.keys(one.wrong ?? {}) as Name[]).filter((name) => one.wrong![name]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const bad = next ? (wrongIn(part).length ? at : -1) : parts.findIndex((one) => wrongIn(one).length);
    if (bad >= 0) {
      setAt(bad);
      return fields.refuse(wrongIn(parts[bad]!));
    }
    if (next) return setAt(at + 1);
    onSave();
  }

  return (
    <Sheet
      className="set-sheet"
      title={title}
      lede={lede}
      icon={icon}
      held={busy}
      focus={fresh ? undefined : "[role=dialog]"}
      onClose={onClose}
      top={
        several &&
        (fresh ? (
          <div className="people-steps">
            <p aria-live="polite">
              {t("step", { step: at + 1, steps: parts.length })}
              <b>{part.label}</b>
            </p>
            <span aria-hidden="true">
              {parts.map((one, i) => (
                <i key={one.id} className={i <= at ? "on" : undefined} />
              ))}
            </span>
          </div>
        ) : (
          <div className="set-parts">
            <Segments
              label={title}
              value={part.id}
              options={parts.map(({ id, label }) => ({ id, label }))}
              onChange={(to) => setAt(parts.findIndex((one) => one.id === to))}
            />
          </div>
        ))
      }
      foot={
        <>
          <RippleButton className="people-pill" disabled={busy} onClick={() => (fresh && at ? setAt(at - 1) : onClose())}>
            {fresh && at ? t("people:back") : t("cancel")}
          </RippleButton>
          <Go form={id} text={next ? t("people:next") : save} busyText={t("saving")} busy={busy} disabled={unchanged} />
        </>
      }
    >
      <form id={id} ref={fields.form} className="people-form" key={part.id} onSubmit={submit} noValidate>
        {part.body}
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}

/** A choice from a menu, in the outline every field has. */
export function Pick({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: PickerOption[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="field field-filled">
      <span className="field-label">{label}</span>
      <SelectMenu label={label} value={value} options={options} width={280} className="people-select" onChange={onChange} />
    </div>
  );
}

/** Room for a few sentences, in the outline every field has. */
export function Area({
  label,
  error,
  ...input
}: { label: string; error?: string } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className">) {
  const id = useId();
  return (
    <div className="field field-filled">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        className="visit-note"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {...input}
      />
      {error && (
        <p className="field-error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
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
