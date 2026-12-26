/**
 * What the Messages page and the audit log share: the choice of what is shown,
 * the step from day to day or week to week, the page in one line, and the
 * bars. Styles: styles/messages-audit.css.
 */

import { type ComponentType, createContext, type CSSProperties, type ReactNode, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { EmptyState } from "../components/EmptyState";
import { ChevronLeft, ChevronRight } from "../components/icons";
import { Chevron, type PickerOption, SelectMenu } from "../components/Pickers";
import { Go, Sheet } from "../components/Sheet";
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

/** Whether a choice stands in the sheet, as a field, or in the bar, as words that open a menu. */
const InSheet = createContext(false);

/**
 * What the page shows. A wide screen has room for each choice in the bar; on a
 * phone or a tablet they are one line of words, and all of them open together.
 */
export function Shown({
  words,
  icon,
  children,
}: {
  /** What is shown now, such as "Today, all units". */
  words: string;
  icon: ComponentType<{ size?: number }>;
  children: ReactNode;
}) {
  const { t } = useTranslation("desk");
  const wide = useTier() === "desktop";
  const [open, setOpen] = useState(false);
  if (wide) return <div className="log-ways">{children}</div>;
  return (
    <>
      <RippleButton
        className="top-when report-covers"
        aria-haspopup="dialog"
        aria-label={t("shown.open", { words })}
        onClick={() => setOpen(true)}
      >
        <span>{words}</span>
        <Chevron />
      </RippleButton>
      {open && (
        <Sheet
          title={t("shown.title")}
          icon={icon}
          focus=".people-form button"
          onClose={() => setOpen(false)}
          foot={<Go text={t("shown.done")} onClick={() => setOpen(false)} />}
        >
          <InSheet.Provider value={true}>
            <div className="people-form report-choose">{children}</div>
          </InSheet.Provider>
        </Sheet>
      )}
    </>
  );
}

/** One choice from a list. */
export function Pick({
  label,
  ...menu
}: {
  label: string;
  value: string;
  options: PickerOption[];
  width?: number;
  onChange: (id: string) => void;
}) {
  const field = useContext(InSheet);
  const list = <SelectMenu {...menu} label={label} searchable={menu.options.length > 8} className={field ? "people-select" : "top-when"} />;
  if (!field) return list;
  return (
    <div className="field field-filled">
      <span className="field-label">{label}</span>
      {list}
    </div>
  );
}

/** One day, or the week it falls in. Nothing is recorded after `last`. */
export function PickDay({
  value,
  last,
  text,
  label,
  onPick,
}: {
  value: string;
  last: string;
  text: string;
  label: string;
  onPick: (day: string) => void;
}) {
  const field = useContext(InSheet);
  return (
    <DatePickerMenu
      value={value}
      maxDate={last}
      label={label}
      buttonLabel={text}
      compact={false}
      buttonClass={field ? "report-date" : "top-when log-when"}
      onChange={onPick}
    />
  );
}

/** One step back or on, at the end of the title's row. */
export function Steps({ back, next, atEnd, onStep }: { back: string; next: string; atEnd: boolean; onStep: (by: 1 | -1) => void }) {
  return (
    <>
      <RippleButton className="top-button" aria-label={back} onClick={() => onStep(-1)}>
        <ChevronLeft size={22} />
      </RippleButton>
      <RippleButton className="top-button" aria-label={next} disabled={atEnd} onClick={() => onStep(1)}>
        <ChevronRight size={22} />
      </RippleButton>
    </>
  );
}

/** The page in one line, and the parts of its list. */
export function Parts({ line, children }: { line: ReactNode; children?: ReactNode }) {
  return (
    <div className="log-parts">
      <p className="top-line">{line}</p>
      {children}
    </div>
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
