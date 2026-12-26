/**
 * A row's actions behind one button (feedback 2026-10-06). Five square icons
 * in a row's last column spilled over the role beside them, and said nothing
 * until hovered; the menu names each action and keeps the row to one button.
 *
 * Built like Download report (staff/ReportDownload.tsx): the platform's menu
 * on <body>, placed by useMenu, so no card on the page can paint over it.
 */

import { type ComponentType, type CSSProperties, type ReactNode, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { useMenu } from "./FilterMenu";
import { Close, Dots } from "./icons";

export interface RowAction {
  key: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
  pick: () => void;
  /** Why the action is not offered here, shown under it; the item is then disabled. */
  unavailable?: string | null;
  danger?: boolean;
}

export function RowActions({
  label,
  title,
  actions,
  disabled,
  face,
  look = "square-button row-actions-button",
  icon: IconComponent = Dots,
}: {
  label: string;
  /** Whose they are, at the head of the menu. */ title?: string;
  actions: RowAction[];
  disabled?: boolean;
  /** What is pressed, where it says more than three dots do. */
  face?: ReactNode;
  look?: string;
  /** What the button shows in place of three dots, where the menu is about one thing. */
  icon?: ComponentType<{ size?: number }>;
}) {
  const { t } = useTranslation("people");
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { place, admin } = useMenu({
    open,
    onClose: close,
    anchor: button,
    panel,
    width: 290,
    align: "end",
    roomNeeded: 60 + actions.length * 56,
  });

  return (
    <>
      <button
        ref={button}
        type="button"
        className={look}
        aria-label={face ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((shown) => !shown)}
      >
        {face ?? <IconComponent size={look === "top-button" ? 22 : 18} />}
      </button>
      {open &&
        createPortal(
          <div className={`menu-layer${admin ? " menu-admin" : ""}`}>
            <div className="menu-scrim menu-scrim-clear" onClick={close} aria-hidden="true" />
            <div ref={panel} className="filter-menu choice-menu" role="menu" aria-label={label} style={place}>
              <div className="filter-menu-head">
                <h2>{title ?? t("actions")}</h2>
                <button type="button" className="icon-button" onClick={close} aria-label={t("close")}>
                  <Close size={16} />
                </button>
              </div>
              <div className="choice-list">
                {actions.map(({ key, label: name, icon: ActionIcon, pick, unavailable, danger }, i) => (
                  <button
                    key={key}
                    type="button"
                    role="menuitem"
                    className={`suggest-item choice-item${danger ? " choice-item-danger" : ""}`}
                    style={{ "--i": i } as CSSProperties}
                    disabled={Boolean(unavailable)}
                    onClick={() => {
                      close();
                      pick();
                    }}
                  >
                    <span className="choice-logo" aria-hidden="true">
                      <ActionIcon size={17} />
                    </span>
                    <span className="suggest-text">
                      <span className="suggest-main">{name}</span>
                      {unavailable && <span className="suggest-hint">{unavailable}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
