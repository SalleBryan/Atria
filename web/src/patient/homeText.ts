/**
 * Language-aware wording for the patient Home screen (NFR-L10N-01). The English
 * helpers in `data.tsx` are shared by other screens and stay as they are; these
 * read the same clock and answer in the active language. Times, XAF amounts and
 * the clinic's zone follow the region pack, not the language (NFR-L10N-02).
 */

import type { TFunction } from "i18next";

import { clock } from "./data";

const ZONE = "Africa/Douala";
const intl = (lng: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(lng === "fr" ? "fr-FR" : "en-GB", { timeZone: ZONE, ...options });

/** "Wed 10 Sep" in English and Pidgin, "mer. 10 sept." in French. */
export function dayShort(instant: string | Date, lng: string): string {
  if (lng !== "fr") return clock.day(instant);
  return intl(lng, { weekday: "short", day: "numeric", month: "short" }).format(new Date(instant));
}

/** Month tile, upper case. */
export function monthTile(instant: string | Date, lng: string): string {
  if (lng !== "fr") return clock.month(instant);
  return intl(lng, { month: "short" }).format(new Date(instant)).replace(/\.$/, "").toUpperCase();
}

export function dayLong(instant: string | Date, lng: string): string {
  if (lng !== "fr") return clock.long(instant);
  return intl(lng, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(instant));
}

/** The day in as few words as it takes: "Today", "Tomorrow", else "Fri 25 Dec". */
export function dayNear(t: TFunction, instant: string, lng: string, now = new Date()): string {
  const midnight = (at: string | Date) => Date.parse(`${clock.isoDate(at)}T00:00:00Z`);
  const days = Math.round((midnight(instant) - midnight(now)) / 86400000);
  if (days === 0) return t("hero.today");
  return days === 1 ? t("until.tomorrow") : dayShort(instant, lng);
}
