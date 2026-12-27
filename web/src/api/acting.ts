/**
 * The child a guardian is looking after at the moment (ADR 0039). While one is
 * chosen, every request but those about the account itself names them, and the
 * same pages show and book the child's visits. Kept for the tab, so that a
 * reload stays with the child, and forgotten on signing out.
 */

import { useSyncExternalStore } from "react";

export interface Acting {
  patientProfileId: string;
  givenName: string;
}

const KEY = "atria.for";

function kept(): Acting | null {
  try {
    const held = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Acting | null;
    return held?.patientProfileId ? held : null;
  } catch {
    return null;
  }
}

let current = kept();
const listeners = new Set<() => void>();

export const actingFor = () => current;

export function actFor(child: Acting | null): void {
  if (child?.patientProfileId === current?.patientProfileId) return;
  current = child && { patientProfileId: child.patientProfileId, givenName: child.givenName };
  try {
    if (current) sessionStorage.setItem(KEY, JSON.stringify(current));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Without storage it is kept until the page is reloaded.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useActingFor = () => useSyncExternalStore(subscribe, actingFor);

/** Adds who the request is for. An account is always one's own. */
export function sayWhoFor(headers: Headers, path: string): void {
  if (current && !/^\/me(\/|\?|$)/.test(path)) headers.set("X-Atria-For", current.patientProfileId);
}
