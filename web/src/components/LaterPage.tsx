/**
 * A part of the app that is fetched when it is first opened, so nobody
 * downloads the console to book a visit (NFR-PERF-03).
 *
 * The fetch fails without a connection, and after a release has replaced the
 * files an open tab still names. The first failure reloads the page, which
 * picks up the new release; one straight after it is shown, with a way to try
 * again.
 */

import { Component, type ComponentProps, type ComponentType, lazy, type ReactNode, Suspense } from "react";
import { useTranslation } from "react-i18next";

import { useConnection } from "../api/network";
import { RippleButton } from "./controls";
import { EmptyState } from "./EmptyState";
import { Globe } from "./icons";
import { Waiting } from "./Waiting";

const RELOADED = "atria.reloadedAt";
/** A second failure this soon after a reload is not an old release. */
const SOON_MS = 60_000;

function reloadedJustNow(): boolean {
  try {
    const before = Number(sessionStorage.getItem(RELOADED));
    sessionStorage.setItem(RELOADED, String(Date.now()));
    return Date.now() - before < SOON_MS;
  } catch {
    // Without storage it cannot tell, and must not reload for ever.
    return true;
  }
}

/** Reload, behind a name the tests can stand in for. */
export const page = { reload: () => window.location.reload() };

export function later<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): ComponentType<P> {
  const Part = lazy(() =>
    load().catch((error: unknown) => {
      if (!navigator.onLine || reloadedJustNow()) throw error;
      page.reload();
      // Nothing to show: the page is on its way out.
      return new Promise<never>(() => undefined);
    }),
  );
  return function Later(props: P) {
    return (
      <Failed>
        <Suspense fallback={<Waiting />}>
          <Part {...(props as ComponentProps<typeof Part>)} />
        </Suspense>
      </Failed>
    );
  };
}

class Failed extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(error: unknown) {
    // Only a file that did not come. Anything else is a fault in the page
    // itself, and is thrown on as it always was.
    if (!/dynamically imported module|Importing a module|module script|preload|fetch/i.test(String(error))) throw error;
    return { failed: true };
  }

  render() {
    return this.state.failed ? <NotLoaded /> : this.props.children;
  }
}

function NotLoaded() {
  const { t } = useTranslation("common");
  const offline = useConnection() === "offline";
  return (
    <main className="page-waiting page-unreachable">
      <EmptyState icon={Globe} title={t("notLoaded.title")} body={t(offline ? "notLoaded.offline" : "notLoaded.body")}>
        <div className="unreachable-actions">
          <RippleButton className="dock-button" onClick={() => page.reload()}>
            {t("unreachable.again")}
          </RippleButton>
        </div>
      </EmptyState>
    </main>
  );
}
