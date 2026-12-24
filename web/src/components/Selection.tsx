/**
 * Choosing cards of a paged list to act on together (2026-09-30), as phones do
 * it: "Select" turns every card into one that is chosen by pressing it, and a
 * bar says how many are chosen and what can be done to them. The choice is
 * the page's own: moving to another page, or searching, starts again, so
 * nothing unseen is ever included.
 */

import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import i18n from "../i18n";
import { RippleButton } from "./controls";
import { Close, Trash, Undo } from "./icons";

export function useSelection(selectable: string[], resetKey: unknown) {
  const [on, setOn] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  // Another page, search or filter: nothing carries over.
  useEffect(() => setChosen(new Set()), [resetKey]);
  const key = selectable.join("|");
  // A row that left the page (deleted, filtered away) is no longer chosen.
  useEffect(() => setChosen((c) => new Set([...c].filter((id) => selectable.includes(id)))), [key]);

  return useMemo(() => {
    const all = selectable.length > 0 && selectable.every((id) => chosen.has(id));
    return {
      /** Whether the list is being chosen from. */
      on,
      start: () => setOn(true),
      stop: () => {
        setOn(false);
        setChosen(new Set());
      },
      chosen,
      count: chosen.size,
      all,
      has: (id: string) => chosen.has(id),
      toggle: (id: string) =>
        setChosen((c) => {
          const next = new Set(c);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        }),
      toggleAll: () => setChosen(all ? new Set() : new Set(selectable)),
    };
  }, [on, chosen, selectable]);
}

/** "3 selected", with what can be done to them; shown while the list is being chosen from. */
export function SelectionBar({
  selection,
  onDelete,
  onRestore,
  children,
}: {
  selection: ReturnType<typeof useSelection>;
  onDelete?: () => void;
  onRestore?: () => void;
  /** A page's own batch action, before Restore and Delete. */
  children?: ReactNode;
}) {
  const { t } = useTranslation("people");
  return (
    <div className="people-bar" role="region" aria-label={t("select.region")}>
      <RippleButton className="icon-button" aria-label={t("select.stop")} onClick={selection.stop}>
        <Close size={19} />
      </RippleButton>
      <b aria-live="polite">{selection.count ? t("select.count", { count: selection.count }) : t("select.none")}</b>
      <RippleButton className="people-pill" onClick={selection.toggleAll}>
        {selection.all ? t("select.noneAll") : t("select.all")}
      </RippleButton>
      {children}
      {onRestore && (
        <RippleButton className="people-pill people-pill-main" onClick={onRestore}>
          <Undo size={16} />
          {t("restore")}
        </RippleButton>
      )}
      {onDelete && (
        <RippleButton className="people-pill people-pill-danger" onClick={onDelete}>
          <Trash size={16} />
          {t("delete")}
        </RippleButton>
      )}
    </div>
  );
}

/**
 * Runs [one] for each id in turn, and says what happened. A batch fails only
 * when nothing went through; otherwise it reports what could not be done.
 */
export async function forEach(ids: string[], one: (id: string) => Promise<unknown>): Promise<{ done: number; failed: number }> {
  let done = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      await one(id);
      done += 1;
    } catch {
      failed += 1;
    }
  }
  if (!done && failed) throw new Error(i18n.t("people:select.failed", { count: failed }));
  return { done, failed };
}
