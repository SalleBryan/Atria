import { type FocusEvent, useRef, useState } from "react";

/**
 * A field says what is wrong once it has been left, and stops as soon as it is
 * right. A refused submit points at every wrong field, shakes, and puts the
 * cursor in the first, unless somebody has gone on to another field by then.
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
      const from = document.activeElement;
      requestAnimationFrame(() => {
        const box = form.current;
        if (!box) return;
        box.classList.remove("input-nudge");
        void box.offsetWidth; // restart the animation
        box.classList.add("input-nudge");
        const now = document.activeElement;
        if (now === from || now === document.body) box.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      });
    },
  };
}
