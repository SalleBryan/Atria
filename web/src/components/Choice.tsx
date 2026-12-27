/**
 * One answer out of a few, in a row of joined buttons, with the question over
 * it and what the answer means beside it. Nothing is chosen until the person
 * chooses. The arrow keys move along it, as in any set of radio buttons.
 */

import { type KeyboardEvent, useId, useRef } from "react";

export function Choice<T extends string>({
  label,
  said,
  wrong,
  value,
  options,
  onChange,
}: {
  label: string;
  /** What the answer means, or how to give one. */
  said?: string;
  wrong?: string;
  value: T | null;
  /** `name` is what a screen reader says, where the label alone is a number. */
  options: readonly { id: T; label: string; name?: string }[];
  onChange: (id: T) => void;
}) {
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const at = options.findIndex((o) => o.id === value);
  function key(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const to = (Math.max(at, 0) + (at < 0 ? 0 : step) + options.length) % options.length;
    onChange(options[to]!.id);
    row.current?.querySelectorAll("button")[to]?.focus();
  }
  return (
    <div className="choice">
      <p className="choice-head">
        <b id={id}>{label}</b>
        {said && <span>{said}</span>}
      </p>
      <div
        ref={row}
        className={`choice-row${wrong ? " choice-wrong" : ""}`}
        role="radiogroup"
        aria-labelledby={id}
        aria-invalid={wrong ? true : undefined}
        onKeyDown={key}
      >
        {options.map((option, i) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={option.id === value}
            aria-label={option.name}
            tabIndex={i === Math.max(at, 0) ? 0 : -1}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {wrong && (
        <p className="field-error" role="alert">
          {wrong}
        </p>
      )}
    </div>
  );
}
