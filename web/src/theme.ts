/**
 * Light or dark. A person chooses light, dark, or to follow their device,
 * which is what a new browser does. The choice stays on this browser: a phone
 * at night and the desk's computer by day may well differ.
 *
 * The word goes on <html data-theme>, and tokens.css answers it. index.html
 * writes it first, before anything is drawn, with the same rules as here, so
 * the wrong theme is never seen (theme.test.ts runs both side by side).
 */

import { useLayoutEffect, useSyncExternalStore } from "react";

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

const KEY = "atria.theme";
/** Set while "/" leads into the app on this browser; without it "/" is the front page. */
const HOME = "atria.home";
/** What a phone paints its own bars with. */
const BAR = { light: "#2461db", dark: "#0d1424" };

const device = () => window.matchMedia?.("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();
/** The front page is drawn in light and stays so (landing.css). */
let lightOnly = 0;

export function storedTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY) as Theme;
    if (THEMES.includes(saved)) return saved;
  } catch {
    // Storage can be blocked; the device decides then.
  }
  return "system";
}

let current = storedTheme();

function apply() {
  const dark = !lightOnly && (current === "dark" || (current === "system" && Boolean(device()?.matches)));
  const word = dark ? "dark" : "light";
  document.documentElement.dataset.theme = word;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR[word]);
}

export function setTheme(next: Theme) {
  current = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // It holds until the page is closed.
  }
  apply();
  for (const tell of listeners) tell();
}

/** Follows the device, and a choice made in another tab. index.html has set the first one. */
export function followTheme() {
  device()?.addEventListener?.("change", apply);
  window.addEventListener("storage", (event) => {
    if (event.key !== KEY) return;
    current = storedTheme();
    apply();
    for (const tell of listeners) tell();
  });
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => current,
  );
}

/** For a page drawn in light alone. */
export function useLightOnly(on = true) {
  useLayoutEffect(() => {
    if (!on) return;
    lightOnly += 1;
    apply();
    return () => {
      lightOnly -= 1;
      apply();
    };
  }, [on]);
}

/** Whether "/" leads into the app on this browser, or shows the front page. */
export function hadHome(): boolean {
  try {
    return localStorage.getItem(HOME) !== null;
  } catch {
    return false;
  }
}
export function rememberHome(home: boolean) {
  try {
    if (home) localStorage.setItem(HOME, "1");
    else localStorage.removeItem(HOME);
  } catch {
    // The front page is assumed at "/", as on a first visit.
  }
}
