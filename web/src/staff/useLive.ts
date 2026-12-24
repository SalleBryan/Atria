/**
 * A reading kept fresh while it is on screen. One that worked stays when a
 * later one fails, so a dropped connection never empties the page.
 */

import { useCallback, useEffect, useState } from "react";

import { api } from "../api/client";
import { startPolling } from "../api/network";

export type Live<T> = { status: "loading" } | { status: "failed" } | { status: "ready"; data: T };

const REFRESH_MS = 60_000;

/** `read` is asked with the key; the default is one GET. Pass a function that keeps its identity. */
export function useLive<T>(
  key: string | null,
  { every = REFRESH_MS, read = api as (path: string) => Promise<T> }: { every?: number; read?: (key: string) => Promise<T> } = {},
): { live: Live<T>; again: () => void; refresh: () => void } {
  const [held, setHeld] = useState<{ key: string | null; live: Live<T> }>({ key, live: { status: "loading" } });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!key) return;
    let on = true;
    const ask = () =>
      read(key).then(
        (data) => {
          if (on) setHeld({ key, live: { status: "ready", data } });
        },
        (caught: unknown) => {
          if (on) setHeld((was) => (was.key === key && was.live.status === "ready" ? was : { key, live: { status: "failed" } }));
          throw caught;
        },
      );
    const stop = startPolling(ask, every, { immediate: true });
    return () => {
      on = false;
      stop();
    };
  }, [key, turn, every, read]);
  const again = useCallback(() => {
    setHeld({ key, live: { status: "loading" } });
    setTurn((n) => n + 1);
  }, [key]);
  /** Reads again while what is on screen stays. */
  const refresh = useCallback(() => setTurn((n) => n + 1), []);
  return { live: held.key === key ? held.live : { status: "loading" }, again, refresh };
}
