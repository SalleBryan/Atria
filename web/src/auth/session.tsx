/**
 * Who is signed in, as the API sees them.
 *
 * A Cognito session alone is not enough: an account the API cannot resolve,
 * such as a confirmed patient whose records the trigger has not written, has
 * valid tokens and no access. So the session is "signed in" only once GET /me
 * answers, and the roles it returns decide where the person lands.
 */

import { fetchAuthSession, signOut as amplifySignOut } from "aws-amplify/auth";
import { Hub } from "aws-amplify/utils";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { actFor } from "../api/acting";
import { api, type Me } from "../api/client";
import { isTransient } from "../api/failure";
import { deviceOnline, onRefused } from "../api/network";
import { forgetPush } from "../api/push";
import { servedBy } from "../tenant";
import { type Audience, configureFor, lastAudience, trusted, untrust } from "./config";
import { joining } from "./joining";

type State =
  | { status: "loading" }
  /** `chosen`: they signed out. `ended`: their access stopped while a page was open. */
  | { status: "signed-out"; why?: "chosen" | "ended" }
  | { status: "signed-in"; me: Me; audience: Audience }
  /** Signed in on this device, but nothing answered when the account was read. */
  | { status: "unreachable"; audience: Audience }
  | { status: "unresolved"; message: string };

interface Session {
  state: State;
  /** Ask the API again, after a sign-in completes. */
  refresh: (audience: Audience) => Promise<State>;
  /** This device, or every device the account is signed in on (FR-ACC-12). */
  signOut: (options?: { everywhere?: boolean }) => Promise<void>;
}

/** Exported for the development preview (src/dev), which supplies a fixed session. */
export const SessionContext = createContext<Session | null>(null);

async function resolve(audience: Audience): Promise<State> {
  configureFor(audience);
  try {
    const session = await fetchAuthSession();
    if (!session.tokens?.accessToken) return { status: "signed-out" };
  } catch (error) {
    // Renewing the session needs the network. Without it they are still signed in.
    const noAnswer = !deviceOnline() || (error instanceof Error && error.name === "NetworkError");
    return noAnswer ? { status: "unreachable", audience } : { status: "signed-out" };
  }
  try {
    const me = await api<Me>("/me");
    // Every page from here calls the hospital by the name of this person's own (ADR 0049).
    servedBy(me.hospitalName);
    joining.end();
    // The console is a colleague's own work, and most people look after no child here.
    if (audience === "staff" || !me.childrenCount) actFor(null);
    // An administrator never keeps a session past the tab (FR-ACC-10).
    if (audience === "staff" && me.roles.includes("TENANT_ADMIN") && trusted()) untrust();
    return { status: "signed-in", me, audience };
  } catch (error) {
    if (isTransient(error)) return { status: "unreachable", audience };
    return {
      status: "unresolved",
      message: error instanceof Error ? error.message : "Your account could not be loaded.",
    };
  }
}

/**
 * The landing screens a sign-in opens on once (the administrator's Overview,
 * a general practitioner's Queue) remember being seen for the tab. A new
 * sign-in starts afresh, or the next account in the same tab opened on the
 * schedule instead (audit 2026-10-06).
 */
export function forgetLandings(): void {
  try {
    sessionStorage.removeItem("atria.overview");
    sessionStorage.removeItem("atria.queue");
  } catch {
    // Without storage there is nothing to forget.
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });

  const shown = useRef(state);
  shown.current = state;

  const refresh = useCallback(async (audience: Audience) => {
    const next = await resolve(audience);
    // A page already open stays open through a lost connection; its banner says so.
    setState((now) => (next.status === "unreachable" && now.status === "signed-in" && now.audience === audience ? now : next));
    return next;
  }, []);

  // Atria refused what this page sent: signed out on every device, say, or an
  // account that was closed. Asked once more, and only then is it the end.
  useEffect(() => {
    let checking = false;
    return onRefused(() => {
      const now = shown.current;
      if (checking || now.status !== "signed-in") return;
      checking = true;
      void resolve(now.audience)
        .then((next) => {
          if (next.status === "signed-out" || next.status === "unresolved") {
            servedBy(null);
            setState({ status: "signed-out", why: "ended" });
          }
        })
        .finally(() => {
          checking = false;
        });
    });
  }, []);

  useEffect(() => {
    // Google only ever returns a patient, whatever this tab signed in as last.
    const returning = window.location.pathname.startsWith("/auth/callback");
    void refresh(returning ? "patient" : lastAudience());
    // Google returns to /auth/callback and Amplify finishes the exchange in
    // the background; this is the moment the patient is actually signed in.
    return Hub.listen("auth", ({ payload }) => {
      if (payload.event === "signInWithRedirect") void refresh("patient");
    });
  }, [refresh]);

  const signOut = useCallback(async (options?: { everywhere?: boolean }) => {
    // First, while the sign-in can still say whose notices these are.
    await forgetPush({ everywhere: options?.everywhere });
    try {
      await amplifySignOut({ global: Boolean(options?.everywhere) });
    } catch {
      // Revoking everywhere needs the network. This device signs out anyway.
      await amplifySignOut();
    }
    untrust();
    forgetLandings();
    actFor(null);
    servedBy(null);
    setState({ status: "signed-out", why: "chosen" });
  }, []);

  const value = useMemo(() => ({ state, refresh, signOut }), [state, refresh, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}

/**
 * The temporary password, held in memory between the staff sign-in screen and
 * the first sign-in screen so the second can refuse it as the new one
 * (ADR 0018). Never written to storage or to history state: a reload drops it
 * and sends the person back to sign in again, which is the safe outcome.
 */
let pendingTemporary: { email: string; password: string } | null = null;

export const firstSignIn = {
  hold(email: string, password: string) {
    pendingTemporary = { email, password };
  },
  peek() {
    return pendingTemporary;
  },
  clear() {
    pendingTemporary = null;
  },
};
