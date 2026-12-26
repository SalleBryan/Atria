/**
 * Deleting an account (2026-09-29): the one pop-up for a patient deleting
 * their own, and an administrator deleting a patient's or a staff account.
 * Whoever deletes, the account waits 30 days before it is erased and can be
 * restored until then, and the pop-up says so before anything happens.
 */

import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { messageFor } from "../auth/errors";
import { Calendar, ChevronRight, Trash, Undo } from "./icons";
import { Ask } from "./Sheet";

/** Does one thing when it is agreed to, and says why when it could not. */
function useAgreed(run: () => Promise<void>, refusal?: (caught: unknown) => string | null) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const agree = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await run();
    } catch (caught) {
      setFailure(refusal?.(caught) ?? messageFor(caught));
      setBusy(false);
    }
  };
  return { busy, failure, onGo: () => void agree() };
}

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
  const agreed = useAgreed(onConfirm, refusal);
  return (
    <Ask
      danger
      title={title}
      lede={lede}
      icon={Trash}
      keep={t("deletion.keep")}
      go={confirmLabel}
      busyText={t("deletion.busy")}
      onClose={onClose}
      {...agreed}
    >
      {before}
      <ul className="ask-points">
        {points.map((point) => (
          <li key={point}>
            <ChevronRight size={16} />
            {point}
          </li>
        ))}
      </ul>
      <p className="ask-note">
        <Calendar size={18} />
        <span>{t("deletion.grace")}</span>
      </p>
    </Ask>
  );
}

/** Taking a deleted account back within its 30 days. */
export function RestoreDialog({ name, onConfirm, onClose }: { name: string; onConfirm: () => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation("people");
  return (
    <Ask
      title={t("restoring.title", { name })}
      lede={t("restoring.body")}
      icon={Undo}
      keep={t("restoring.leave")}
      go={t("restoring.do")}
      busyText={t("restoring.busy")}
      onClose={onClose}
      {...useAgreed(onConfirm)}
    />
  );
}

/** Taking several deleted accounts back within their 30 days. */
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
  return (
    <Ask
      title={t(`restoring.${noun}`, { count })}
      lede={t("restoring.bodyMany")}
      icon={Undo}
      keep={t("restoring.leaveMany")}
      go={t("restore")}
      busyText={t("restoring.busy")}
      onClose={onClose}
      {...useAgreed(onConfirm)}
    />
  );
}

/** Whole days until a purge instant, never below zero. */
export function daysLeft(purgeAt: string | null | undefined): number {
  if (!purgeAt) return 0;
  return Math.max(0, Math.ceil((Date.parse(purgeAt) - Date.now()) / 86400000));
}
