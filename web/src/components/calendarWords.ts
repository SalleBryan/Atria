/** The calendars' months, weekdays and dates in the language being read (NFR-L10N-01). */

import { useTranslation } from "react-i18next";

import { dayLong, dayShort } from "../patient/homeText";

export function useCalendarWords() {
  const { t, i18n } = useTranslation();
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const names = (options: Intl.DateTimeFormatOptions, count: number, at: (i: number) => number) => {
    const format = new Intl.DateTimeFormat(lng === "fr" ? "fr-FR" : "en-GB", { timeZone: "UTC", ...options });
    return Array.from({ length: count }, (_, i) => format.format(at(i)));
  };
  return {
    t,
    months: names({ month: "long" }, 12, (m) => Date.UTC(2024, m, 1)),
    monthsShort: names({ month: "short" }, 12, (m) => Date.UTC(2024, m, 1)),
    // The first of January 2024 was a Monday, and weeks start on one here.
    weekdays: names({ weekday: "short" }, 7, (d) => Date.UTC(2024, 0, 1 + d)),
    letters: names({ weekday: "narrow" }, 7, (d) => Date.UTC(2024, 0, 1 + d)),
    short: (date: Date) => dayShort(date, lng),
    long: (date: Date) => dayLong(date, lng),
  };
}
