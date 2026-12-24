/**
 * What the Messages page and the audit log share: the head of the page, the
 * way from one of its views to another, the step from day to day or week to
 * week, the statement, and the bars. Styles: styles/messages-audit.css.
 */

import { type ComponentType, type CSSProperties, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { EmptyState } from "../components/EmptyState";
import { ChevronLeft, ChevronRight, Pulse } from "../components/icons";
import { useTier } from "../layout/fit";

/** What is shown is kept in the address, so a page can be linked to and reloaded as it is. */
export function useAddress() {
  const [params, setParams] = useSearchParams();
  const go = (next: Record<string, string | null>) => {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value === null) merged.delete(key);
      else merged.set(key, value);
    }
    setParams(merged, { replace: true });
  };
  return { params, go };
}

/**
 * The page's name with its controls. On a phone `corner` sits beside the brand
 * and `step` beside the name; the views take a row of their own.
 */
export function PageHead({ title, views, step, corner }: { title: string; views?: ReactNode; step?: ReactNode; corner?: ReactNode }) {
  const phone = useTier() === "mobile";
  if (!phone)
    return (
      <header className="desk-bar log-bar">
        <h1>{title}</h1>
        {views}
        <div className="log-controls">
          {corner}
          {step}
        </div>
      </header>
    );
  return (
    <>
      <header className="care-bar">
        <span className="care-logo" aria-hidden="true">
          <Pulse size={20} />
        </span>
        <span className="care-wordmark">ATRIA</span>
        {corner}
      </header>
      <div className="desk-head">
        <h1>{title}</h1>
        {step}
      </div>
      {views}
    </>
  );
}

/** The page's own views, one track with the open one filled. */
export function Views<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="log-views" role="group" aria-label={label}>
      {options.map(({ id, label: name }) => (
        <RippleButton
          key={id}
          className={`log-view${id === value ? " log-view-on" : ""}`}
          aria-pressed={id === value}
          onClick={() => onChange(id)}
        >
          {name}
        </RippleButton>
      ))}
    </div>
  );
}

/** One step back or on, and the calendar behind the date between them. Nothing is recorded after `last`. */
export function Stepper({
  value,
  last,
  text,
  words,
  onBack,
  onNext,
  onPick,
}: {
  value: string;
  last: string;
  text: string;
  words: { back: string; next: string; pick: string };
  onBack: () => void;
  onNext: () => void;
  onPick: (day: string) => void;
}) {
  return (
    <div className="log-step">
      <RippleButton className="log-step-by" aria-label={words.back} onClick={onBack}>
        <ChevronLeft size={18} />
      </RippleButton>
      <DatePickerMenu
        value={value}
        maxDate={last}
        label={`${words.pick}: ${text}`}
        buttonLabel={text}
        compact={false}
        align="end"
        buttonClass="log-step-day"
        onChange={onPick}
      />
      <RippleButton className="log-step-by" aria-label={words.next} disabled={value >= last} onClick={onNext}>
        <ChevronRight size={18} />
      </RippleButton>
    </div>
  );
}

/** The page's one sentence, on its colour. */
export function Said({ over, title, children }: { over: string; title: string; children?: ReactNode }) {
  return (
    <section className="care-next desk-next log-said" aria-label={over}>
      <p className="care-eyebrow">{over.toUpperCase()}</p>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** A reading that did not come: what is missing, and the way to ask again. */
export function Broken({ icon, title, again }: { icon: ComponentType<{ size?: number }>; title: string; again: () => void }) {
  const { t } = useTranslation("desk");
  return (
    <EmptyState icon={icon} title={title} body={t("broken.body")}>
      <button type="button" className="account-change" onClick={again}>
        {t("tryAgain")}
      </button>
    </EmptyState>
  );
}

export interface Part {
  label: string;
  color: string;
  value: number;
}

const wordsOf = (parts: Part[]) =>
  parts
    .filter((p) => p.value > 0)
    .map((p) => `${p.label} ${p.value}`)
    .join(", ");

export function Legend({ items }: { items: Omit<Part, "value">[] }) {
  return (
    <p className="chart-legend">
      {items.map(({ label, color }) => (
        <span key={label}>
          <i style={{ background: color }} aria-hidden="true" />
          {label}
        </span>
      ))}
    </p>
  );
}

/** Bars to one scale, each split into its parts. Pointed at, tapped or focused, one says its figures in words. */
export function Bars({
  title,
  note,
  rows,
  late = false,
}: {
  title: string;
  note: string;
  rows: { id: string; label: string; parts: Part[] }[];
  /** Beside the list on a wide screen, and after it on a narrow one. */
  late?: boolean;
}) {
  const { i18n } = useTranslation();
  const [at, setAt] = useState<string | null>(null);
  const totals = rows.map((row) => row.parts.reduce((sum, p) => sum + p.value, 0));
  const top = Math.max(1, ...totals);
  const shown = rows.find((row) => row.id === at);
  const legend = (rows[0]?.parts ?? []).filter((_, i) => rows.some((row) => (row.parts[i]?.value ?? 0) > 0));
  return (
    <section className={`chart-card log-card${late ? " log-late" : ""}`} aria-label={title}>
      <h3>{title}</h3>
      <p className="chart-said" aria-live="polite">
        {shown ? `${shown.label}: ${wordsOf(shown.parts)}` : note}
      </p>
      <ul className="chart-bars log-bars" onMouseLeave={() => setAt(null)}>
        {rows.map((row, i) => (
          <li key={row.id}>
            <button
              type="button"
              className={at && at !== row.id ? "chart-dim" : undefined}
              style={{ "--i": i } as CSSProperties}
              aria-label={`${row.label}: ${wordsOf(row.parts)}`}
              onMouseEnter={() => setAt(row.id)}
              onFocus={() => setAt(row.id)}
              onBlur={() => setAt(null)}
              onClick={() => setAt(row.id)}
            >
              <span className="chart-unit">{row.label}</span>
              <span className="chart-track">
                <span className="chart-bar" style={{ width: `${((totals[i] ?? 0) / top) * 100}%` }}>
                  {row.parts
                    .filter((p) => p.value > 0)
                    .map((p) => (
                      <span key={p.label} style={{ flexGrow: p.value, background: p.color }} />
                    ))}
                </span>
              </span>
              <b>{(totals[i] ?? 0).toLocaleString(i18n.resolvedLanguage === "fr" ? "fr-FR" : "en-GB")}</b>
            </button>
          </li>
        ))}
      </ul>
      <Legend items={legend} />
    </section>
  );
}
