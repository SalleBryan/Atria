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
import { EntryPage } from "./EntryPage";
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
    <EntryPage
      staff={audience === "staff"}
      title={t("unreachable.title")}
      lede={t(offline ? "unreachable.offline" : "unreachable.body")}
      link={{ text: t("unreachable.signOut"), onClick: () => void signOut() }}
    >
      <TryAgain busy={busy} onClick={() => void now()} />
    </EntryPage>
  );
}

/** What the page says in a picture, and asking again: closed to a circle while it does. */
export function TryAgain({ busy = false, onClick }: { busy?: boolean; onClick: () => void }) {
  const { t } = useTranslation("common");
  return (
    <>
      <span className="entry-lost" aria-hidden="true">
        <Globe size={32} />
      </span>
      <div className="entry-dock entry-again">
        <RippleButton
          className={`entry-go${busy ? " entry-go-round" : ""}`}
          disabled={busy}
          aria-busy={busy || undefined}
          aria-label={busy ? t("unreachable.trying") : undefined}
          onClick={onClick}
        >
          {busy ? <LoadingIndicator size={26} label={t("unreachable.trying")} /> : t("unreachable.again")}
        </RippleButton>
      </div>
    </>
  );
}
