/**
 * The page a signed-out person asked for, kept while they sign in: the visit
 * an email or a notification links to must not end on Home.
 *
 * Kept in the tab, not in the address, so it lasts through Google and the
 * emailed code. Only a page of this site is ever kept, and it is forgotten as
 * soon as a signed-in screen opens, or when somebody chooses to sign out: the
 * next person on a shared device does not land on the last one's visit.
 */

import type { Audience } from "./config";

const KEY = "atria.return-to";
const HOME: Record<Audience, string> = { patient: "/home", staff: "/console" };

/** One leading slash: "//elsewhere" and "/\elsewhere" are other sites to a browser. */
const inside = (path: string) => /^\/(?![/\\])/.test(path);
const areaOf = (path: string): Audience => (/^\/console(?![^/?#])/.test(path) ? "staff" : "patient");

export const returnTo = {
  keep(path: string): void {
    if (!inside(path)) return;
    try {
      sessionStorage.setItem(KEY, path);
    } catch {
      // Without storage they land on their home page, as before.
    }
  },
  /** Where this person goes once signed in: the page they asked for, or their home. */
  path(audience: Audience): string {
    try {
      const kept = sessionStorage.getItem(KEY);
      if (kept && inside(kept) && areaOf(kept) === audience) return kept;
    } catch {
      // As above.
    }
    return HOME[audience];
  },
  clear(): void {
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // Nothing was kept.
    }
  },
};
