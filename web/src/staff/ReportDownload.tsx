/**
 * a file to download, a PDF or an Excel workbook.
 * Every page that gives a file uses it: reports, payments, the audit log
 * and the month's messages.
 *
 * Built like Add to calendar (patient/AddToCalendar.tsx): the platform's menu
 * on <body>, placed by useMenu, so no card on the page can paint over it. The
 * menu drawn inside the page sat under the Attendance tile (audit 2026-10-05).
 */

import { type CSSProperties, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { useMenu } from "../components/FilterMenu";
import { Close, Download } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { useTier } from "../layout/fit";

export interface ReportFormat {
  id: "pdf" | "xlsx";
  label: string;
  hint: string;
  pick: () => void;
}

export function ReportDownload({
  formats,
  admin,
  label,
  busy = false,
}: {
  formats: ReportFormat[];
  admin: boolean;
  /** What is downloaded; the report, unless a page says otherwise. */
  label?: string;
  /** While the file is being read and made. */
  busy?: boolean;
}) {
  const { t } = useTranslation("reports");
  const name = label ?? t("download");
  const small = useTier() !== "desktop";
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { place } = useMenu({ open, onClose: close, anchor: button, panel, width: 280, align: "end", roomNeeded: 230 });

  return (
    <>
      <button
        ref={button}
        type="button"
        className={small ? "top-button report-download" : "top-do report-download"}
        aria-label={name}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={busy || undefined}
        disabled={busy}
        onClick={() => setOpen((shown) => !shown)}
      >
        {busy ? <LoadingIndicator size={20} label={t("file.busy")} /> : <Download size={small ? 22 : 18} />}
        {!small && t("file.get")}
      </button>
      {open &&
        createPortal(
          <div className={`menu-layer${admin ? " menu-admin" : ""}`}>
            <div className="menu-scrim menu-scrim-clear" onClick={close} aria-hidden="true" />
            <div ref={panel} className="filter-menu choice-menu" role="menu" aria-label={name} style={place}>
              <div className="filter-menu-head">
                <h2>{name}</h2>
                <button type="button" className="icon-button" onClick={close} aria-label={t("common:close")}>
                  <Close size={16} />
                </button>
              </div>
              <div className="choice-list">
                {formats.map(({ id, label, hint, pick }, i) => (
                  <button
                    key={id}
                    type="button"
                    role="menuitem"
                    className="suggest-item choice-item"
                    style={{ "--i": i } as CSSProperties}
                    onClick={() => {
                      close();
                      pick();
                    }}
                  >
                    <span className="suggest-icon" aria-hidden="true">
                      <Download size={15} />
                    </span>
                    <span className="suggest-text">
                      <span className="suggest-main">{label}</span>
                      <span className="suggest-hint">{hint}</span>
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
