/** A button that opens a short list where one is chosen: the language, the colours. No native select. */

import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { useMenu } from "./FilterMenu";
import { Check, Close } from "./icons";

export function ChoiceMenu<T extends string>({
  label,
  icon,
  className = "icon-button",
  options,
  value,
  onChange,
  children,
}: {
  label: string;
  /** What the button shows when it says nothing else. */
  icon: ReactNode;
  className?: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  /** With children, the button is whatever they say (a settings row). */
  children?: ReactNode;
}) {
  const { t } = useTranslation("common");
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { place } = useMenu({ open, onClose: close, anchor: button, panel, width: 300, align: "end", roomNeeded: 240 });

  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={children ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
      >
        {children ?? icon}
      </button>
      {open &&
        createPortal(
          <div className="menu-layer">
            <div className="menu-scrim menu-scrim-clear" onClick={close} aria-hidden="true" />
            <div ref={panel} className="filter-menu choice-menu" role="menu" aria-label={label} style={place}>
              <div className="filter-menu-head">
                <h2>{label}</h2>
                <button type="button" className="icon-button" onClick={close} aria-label={t("close")}>
                  <Close size={16} />
                </button>
              </div>
              <div className="choice-list">
                {options.map((option, i) => (
                  <button
                    key={option.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={option.id === value}
                    className="suggest-item choice-item"
                    style={{ "--i": i } as CSSProperties}
                    onClick={() => {
                      close();
                      onChange(option.id);
                    }}
                  >
                    <span className="suggest-text">
                      <span className="suggest-main">{option.label}</span>
                    </span>
                    {option.id === value && <Check size={18} />}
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
