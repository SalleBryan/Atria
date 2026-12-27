/**
 * The phone's "More" (2026-09-28): the places that do not fit in the bottom
 * bar, in the platform's own menu. Signing out and the language are in
 * Account, which has its own place in the bar.
 */

import { type ComponentType, type CSSProperties, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { useMenu } from "../components/FilterMenu";
import { Close, More } from "../components/icons";

interface Item {
  to: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
}

export function MoreMenu({ items, active }: { items: Item[]; active: boolean }) {
  const { t } = useTranslation("staffMenu");
  const navigate = useNavigate();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { place } = useMenu({ open, onClose: close, anchor: button, panel, width: 300, align: "end", roomNeeded: 320 });

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`bottom-item${active ? " active" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
      >
        <span className="bottom-icon">
          <More size={21} />
        </span>
        <span className="bottom-label">{t("more")}</span>
      </button>
      {open &&
        createPortal(
          <div className="menu-layer">
            <div className="menu-scrim menu-scrim-clear" onClick={close} aria-hidden="true" />
            <div ref={panel} className="filter-menu choice-menu" role="menu" aria-label={t("more")} style={place}>
              <div className="filter-menu-head">
                <h2>{t("more")}</h2>
                <button type="button" className="icon-button" onClick={close} aria-label={t("close")}>
                  <Close size={16} />
                </button>
              </div>
              <div className="choice-list">
                {items.map(({ to, label, icon: IconComponent }, i) => (
                  <button
                    key={to}
                    type="button"
                    role="menuitem"
                    className="suggest-item choice-item"
                    style={{ "--i": i } as CSSProperties}
                    onClick={() => {
                      close();
                      navigate(to);
                    }}
                  >
                    <span className="choice-logo" aria-hidden="true">
                      <IconComponent size={18} />
                    </span>
                    <span className="suggest-text">
                      <span className="suggest-main">{label}</span>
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
