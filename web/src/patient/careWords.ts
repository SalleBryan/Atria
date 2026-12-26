/** How Find care names days, sessions, languages and lengths of time, in the reader's language. */

import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { clock } from "./data";
import { dayShort } from "./homeText";
import type { Session } from "./queueSessions";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Noon UTC is 13:00 in Douala: the same date on the hospital's calendar. */
export const noon = (date: string): string => `${date}T12:00:00Z`;
const upper = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function useCareWords() {
  const { t, i18n } = useTranslation("findCare") as unknown as { t: TFunction; i18n: { resolvedLanguage?: string; language: string } };
  const lng = i18n.resolvedLanguage ?? i18n.language;

  /** "today", "tomorrow" or "Wed 23 Dec", for the middle of a sentence. */
  const day = (date: string, now = new Date()): string => {
    if (date === clock.isoDate(now)) return t("when.today");
    if (date === clock.isoDate(new Date(now.getTime() + DAY_MS))) return t("when.tomorrow");
    return dayShort(noon(date), lng);
  };
  /** "tomorrow, morning". */
  const part = (session: Pick<Session, "sessionDate" | "partOfDay">): string =>
    t("when.part", { day: day(session.sessionDate), part: t(`part.${session.partOfDay}`) });
  /** "tomorrow, 10:20". */
  const at = (instant: string): string => t("when.part", { day: day(clock.isoDate(instant)), part: clock.time(instant) });
  const range = (from: string, to: string): string => t("when.range", { from, to });
  /** "24 hours", "90 minutes". */
  const length = (minutes: number): string => (minutes % 60 ? t("minutes", { count: minutes }) : t("hours", { count: minutes / 60 }));

  return { t, lng, day, part, at, range, length, upper };
}

/** A language by its name in the reader's own: "French", "Français". */
export function speaks(code: string, lng: string): string {
  // Browsers have no words for languages in Pidgin, which reads the English ones.
  const names = new Intl.DisplayNames([lng === "fr" ? "fr" : "en"], { type: "language" });
  return upper(names.of(code) ?? code.toUpperCase());
}
