/**
 * Says so, in plain words, when the screen cannot be trusted to be current
 * (audit F16): the device is offline, or it has a network but Atria does not
 * answer. It rises on the fast spatial spring and goes by itself when the
 * connection returns, with a short "Back online" in the snackbar.
 *
 * It floats over the screen rather than pushing it down, so no layout moves.
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { useConnection } from "../api/network";
import { Snackbar } from "../staff/Snackbar";
import { Notice } from "./controls";

export function ConnectionBanner() {
  const { t } = useTranslation("common");
  const connection = useConnection();
  const [checking, setChecking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const was = useRef(connection);

  useEffect(() => {
    if (was.current !== "online" && connection === "online") setSaid(t("connection.back"));
    was.current = connection;
  }, [connection, t]);

  // The browser's offline flag can be wrong either way, so the person can ask
  // for a real check: any answer from Atria, even a refusal, ends the banner.
  async function check() {
    setChecking(true);
    await api("/me").catch(() => undefined);
    setChecking(false);
  }

  return (
    <>
      <div className="connection-slot">
        {connection !== "online" && (
          <Notice tone="error" role="status" className="connection-banner">
            <span className="connection-words">
              <strong>{t(connection === "offline" ? "connection.offline" : "connection.unreachable")}</strong> {t("connection.stale")}{" "}
              {t(connection === "offline" ? "connection.notSent" : "connection.trying")}
            </span>
            <button
              type="button"
              className="connection-retry"
              onClick={() => void check()}
              disabled={checking}
              aria-busy={checking || undefined}
            >
              {t(checking ? "connection.checking" : "connection.now")}
            </button>
          </Notice>
        )}
      </div>
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </>
  );
}
