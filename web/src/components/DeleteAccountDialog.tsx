/**
 * Deleting an account (2026-09-29): the one dialog for a patient deleting
 * their own, and an administrator deleting a patient's or a staff account.
 * Whoever deletes, the account waits 30 days before it is erased and can be
 * restored until then, and the dialog says so before anything happens.
 */

import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { messageFor } from "../auth/errors";
import { Notice } from "./controls";
import { Alert, Trash, Undo } from "./icons";
import { LoadingIndicator } from "./LoadingIndicator";

export function DeleteAccountDialog({
  title,
  lede,
  points,
  confirmLabel,
  before,
  refusal,
  onConfirm,
  onClose,
}: {
  title: string;
  lede: ReactNode;
  /** What to know first, such as the visits still booked with them. */
  before?: ReactNode;
  /** A refusal this account's page can put better than the general words. */
  refusal?: (caught: unknown) => string | null;
  /** What happens at once, each a short sentence. */
  points: string[];
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation("people");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("button.keep")?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function confirm() {
    setBusy(true);
    setFailure(null);
    try {
      await onConfirm();
    } catch (caught) {
      setFailure(refusal?.(caught) ?? messageFor(caught));
      setBusy(false);
    }
  }

  return createPortal(
    <div className="scrim" onClick={() => !busy && onClose()}>
      <div
        ref={dialog}
        className="dialog staff-dialog delete-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-title"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="dialog-icon" aria-hidden="true">
          <Trash size={22} />
        </span>
        <h2 id="delete-title">{title}</h2>
        <p className="dialog-lede">{lede}</p>
        {before}
        <ul className="delete-points">
          {points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        <div className="dialog-note">
          <Alert size={15} />
          <p>{t("deletion.grace")}</p>
        </div>
        {failure && <Notice tone="error">{failure}</Notice>}
        <div className="dialog-actions">
          <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
            {t("deletion.keep")}
          </button>
          <button type="button" className="danger-button" onClick={confirm} disabled={busy} aria-busy={busy || undefined}>
            {busy ? <LoadingIndicator size={20} label={t("deletion.busy")} /> : null}
            {busy ? t("deletion.busy") : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Taking a deleted account back within its 30 days. */
export function RestoreDialog({ name, onConfirm, onClose }: { name: string; onConfirm: () => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation("people");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return createPortal(
    <div className="scrim" onClick={() => !busy && onClose()}>
      <div
        className="dialog staff-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="restore-title"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="dialog-icon dialog-icon-blue" aria-hidden="true">
          <Undo size={22} />
        </span>
        <h2 id="restore-title">{t("restoring.title", { name })}</h2>
        <p className="dialog-lede">{t("restoring.body")}</p>
        {failure && <Notice tone="error">{failure}</Notice>}
        <div className="dialog-actions">
          <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
            {t("restoring.leave")}
          </button>
          <button
            type="button"
            className="staff-primary"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={async () => {
              setBusy(true);
              setFailure(null);
              try {
                await onConfirm();
              } catch (caught) {
                setFailure(messageFor(caught));
                setBusy(false);
              }
            }}
          >
            {busy ? <LoadingIndicator size={20} label={t("restoring.busy")} /> : null}
            {busy ? t("restoring.busy") : t("restoring.do")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Restoring multiple deleted accounts back within their 30 days. */
export function BatchRestoreDialog({
  count,
  noun,
  onConfirm,
  onClose,
}: {
  count: number;
  noun: "accounts" | "patients";
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation("people");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return createPortal(
    <div className="scrim" onClick={() => !busy && onClose()}>
      <div
        className="dialog staff-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="restore-title"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="dialog-icon dialog-icon-blue" aria-hidden="true">
          <Undo size={22} />
        </span>
        <h2 id="restore-title">{t(`restoring.${noun}`, { count })}</h2>
        <p className="dialog-lede">{t("restoring.bodyMany")}</p>
        {failure && <Notice tone="error">{failure}</Notice>}
        <div className="dialog-actions">
          <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
            {t("restoring.leaveMany")}
          </button>
          <button
            type="button"
            className="staff-primary"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={async () => {
              setBusy(true);
              setFailure(null);
              try {
                await onConfirm();
              } catch (caught) {
                setFailure(messageFor(caught));
                setBusy(false);
              }
            }}
          >
            {busy ? <LoadingIndicator size={20} label={t("restoring.busy")} /> : null}
            {busy ? t("restoring.busy") : t("restore")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Whole days until a purge instant, never below zero. */
export function daysLeft(purgeAt: string | null | undefined): number {
  if (!purgeAt) return 0;
  return Math.max(0, Math.ceil((Date.parse(purgeAt) - Date.now()) / 86400000));
}
