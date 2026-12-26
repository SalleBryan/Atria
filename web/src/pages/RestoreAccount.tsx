/**
 * A patient who deleted their account and signs in again within 30 days
 * (2026-09-29): GET /me carries the pending deletion, and the app offers to
 * take it back before anything else. Cancelled visits are not restored, since
 * their times may have gone to somebody else.
 *
 * An account the hospital deleted is only the hospital's to restore.
 */

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, type Me } from "../api/client";
import { messageFor } from "../auth/errors";
import { useSession } from "../auth/session";
import { Notice, RippleButton } from "../components/controls";
import { daysLeft } from "../components/DeleteAccountDialog";
import { EntryPage, GoButton } from "../components/EntryPage";
import { Calendar, CheckMark } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { useTouched } from "../components/useTouched";
import { dayLong } from "../patient/homeText";
import { TENANT } from "../tenant";

export function RestoreAccount({ me }: { me: Me }) {
  const { t, i18n } = useTranslation("signIn");
  const { refresh, signOut } = useSession();
  const [phase, setPhase] = useState<"idle" | "working" | "done" | "leaving">("idle");
  const [error, setError] = useState<string | null>(null);
  const { form, refuse } = useTouched<never>();
  const { purgeAt = null, graceDays = 0, by } = me.deletion ?? {};
  const left = daysLeft(purgeAt);
  const theirs = by !== "ADMIN";

  function fail(message: string) {
    setError(message);
    setPhase("idle");
    refuse([]);
  }

  async function restore(event: FormEvent) {
    event.preventDefault();
    if (phase !== "idle") return;
    setPhase("working");
    setError(null);
    try {
      await api("/me/restore", { method: "POST" });
      setPhase("done");
      navigator.vibrate?.(12);
      const next = await refresh("patient");
      if (next.status === "unreachable") fail(t("errors.NetworkError"));
    } catch (caught) {
      fail(messageFor(caught));
    }
  }

  return (
    <EntryPage title={t("restore.title")} lede={t(theirs ? "restore.lede" : "restore.ledeHospital", { hospital: TENANT.name })}>
      <form ref={form} className="people-form entry-form" onSubmit={restore} noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        {purgeAt && (
          <div className="entry-left">
            <p>
              <b>{left}</b>
              {t("restore.left", { count: left })}
            </p>
            {graceDays > 0 && (
              <span className="entry-left-bar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (left / graceDays) * 100)}%` }} />
              </span>
            )}
            <small>{t("restore.erased", { date: dayLong(purgeAt, i18n.language) })}</small>
          </div>
        )}
        {theirs && (
          <ul className="entry-points">
            <li>
              <CheckMark size={18} />
              {t("restore.back")}
            </li>
            <li>
              <Calendar size={18} />
              {t("restore.visits")}
            </li>
          </ul>
        )}
        <div className="entry-dock">
          {theirs && (
            <GoButton
              phase={phase === "leaving" ? "idle" : phase}
              going={t("restore.going")}
              done={t("restore.done")}
              disabled={phase !== "idle"}
            >
              {t("restore.go")}
            </GoButton>
          )}
          <RippleButton
            className="entry-other"
            disabled={phase !== "idle"}
            aria-busy={phase === "leaving" || undefined}
            onClick={() => {
              setPhase("leaving");
              void signOut();
            }}
          >
            {phase === "leaving" && <LoadingIndicator size={20} label={t("restore.leaving")} />}
            {t(theirs ? "restore.leave" : "console.signOut")}
          </RippleButton>
        </div>
      </form>
    </EntryPage>
  );
}
