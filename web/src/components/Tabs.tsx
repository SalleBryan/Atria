/**
 * The parts of a list, as tabs: the open one is dark with a line under it, so
 * a tab never looks like a button (2026-12-26). A row too long for the screen
 * is swiped, and the open tab is brought into sight.
 */

import { useEffect, useRef } from "react";

import { RippleButton } from "./controls";

export function Tabs<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string; count?: number }[];
  value: T;
  onChange: (id: T) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = row.current;
    const on = box?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!box || !on) return;
    const start = on.offsetLeft - box.offsetLeft;
    const end = start + on.offsetWidth;
    if (start < box.scrollLeft) box.scrollLeft = start - 24;
    else if (end > box.scrollLeft + box.clientWidth) box.scrollLeft = end + 24 - box.clientWidth;
  }, [value]);
  return (
    <div ref={row} className="tabs" role="group" aria-label={label}>
      {options.map(({ id, label: name, count }) => (
        <RippleButton key={id} className={`tab${id === value ? " tab-on" : ""}`} aria-pressed={id === value} onClick={() => onChange(id)}>
          {name} {count !== undefined && <span className="tab-count">{count}</span>}
        </RippleButton>
      ))}
    </div>
  );
}
