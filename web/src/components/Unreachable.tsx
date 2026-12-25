/**
 * A signed-in person whose account could not be read, for want of a
 * connection. They are still signed in, so they are not asked to sign in
 * again: this waits, asks again by itself, and opens the page they came for.
 */

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { startPolling, useConnection } from "../api/network";
import type { Audience } from "../auth/config";
import { useSession } from "../auth/session";
import { RippleButton } from "./controls";
import { EmptyState } from "./EmptyState";
import { Globe } from "./icons";
import { LoadingIndicator } from "./LoadingIndicator";

/** How often it asks again by itself; less often while nothing answers. */
const AGAIN_MS = 10_000;

export function Unreachable({ audience }: { audience: Audience }) {
  const { t } = useTranslation("common");
  const { refresh, signOut } = useSession();
  const offline = useConnection() === "offline";
  const [busy, setBusy] = useState(false);

  const again = useCallback(async () => {
    const next = await refresh(audience);
    // Thrown, so the wait grows while nothing answers.
    if (next.status === "unreachable") throw new Error("still unreachable");
  }, [audience, refresh]);
  useEffect(() => startPolling(again, AGAIN_MS), [again]);

  async function now() {
    setBusy(true);
    await again().catch(() => undefined);
    setBusy(false);
  }

  return (
    <main className="page-waiting page-unreachable">
      <EmptyState icon={Globe} title={t("unreachable.title")} body={t(offline ? "unreachable.offline" : "unreachable.body")}>
        <div className="unreachable-actions">
          <RippleButton className="dock-button" onClick={() => void now()} disabled={busy} aria-busy={busy || undefined}>
            {busy ? <LoadingIndicator size={20} label={t("unreachable.trying")} /> : null}
            {busy ? t("unreachable.trying") : t("unreachable.again")}
          </RippleButton>
          <button type="button" className="link" onClick={() => void signOut()}>
            {t("unreachable.signOut")}
          </button>
        </div>
      </EmptyState>
    </main>
  );
}
