/**
 * How a visit is named and dated wherever a patient meets one: on Home, in My
 * visits, on its own page and in the pop-ups. In the reader's language.
 */

import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { type Ask, askOf } from "./answers";
import { type Appointment, clinicianName, clock, join, type Loaded, stateLabel } from "./data";
import { dayNear, dayShort } from "./homeText";

type Joined = ReturnType<typeof join>;

/** A visit in one of these states is going ahead, so its card needs no label. */
export const AS_PLANNED = ["BOOKED", "CONFIRMED"];

/** An old procedure request (ADR 0026): it never held a time. */
export const isRequest = (visit: Pick<Appointment, "state">): boolean => ["REQUESTED", "DECLINED"].includes(visit.state);

/** Half a year either side of now, a day and a month say enough. */
const NEAR_MS = 182 * 86400000;
const yearOf = (instant: string | Date): string => clock.isoDate(instant).slice(0, 4);

export function useVisitWords() {
  const { t, i18n } = useTranslation(["home", "visits"]) as unknown as {
    t: TFunction;
    i18n: { resolvedLanguage?: string; language: string };
  };
  const lng = i18n.resolvedLanguage ?? i18n.language;

  /** "Dr Name", or the neutral phrase when the directory has no such clinician. */
  const doctor = (clinician: Joined["clinician"]): string => (clinician ? clinicianName(clinician) : t("home:hero.yourClinician"));

  /** Who or what a visit is with. */
  const name = (visit: Appointment, { clinician, type }: Pick<Joined, "clinician" | "type">): string => {
    if (visit.sessionId) return t("home:hero.queue", { place: visit.position ?? "" });
    return isRequest(visit) ? (type?.name ?? t("visits:procedure")) : doctor(clinician);
  };

  /** The state in words, with its tone from the shared table. */
  const standing = (visit: Appointment, data: Loaded) => {
    const { label, tone } = stateLabel(visit.state);
    // A time the unit set is not confirmed until the patient says so (answers.ts).
    if (askOf(visit, join(data, visit).type) === "confirm-time")
      return { label: t("home:state.confirmTime"), tone: "awaiting" as const, asks: true };
    return { label: t(`home:state.${visit.state}`, { defaultValue: label }), tone, asks: false };
  };

  /** "Mon 28 Dec", with the year when the day alone could be taken for another year's. */
  const day = (instant: string | Date): string =>
    yearOf(instant) === yearOf(new Date()) || Math.abs(new Date(instant).getTime() - Date.now()) < NEAR_MS
      ? dayShort(instant, lng)
      : `${dayShort(instant, lng)} ${yearOf(instant)}`;
  /** "Today", "Tomorrow", else the day. */
  const near = (instant: string): string =>
    Math.abs(Date.parse(instant) - Date.now()) < 3 * 86400000 ? dayNear(t, instant, lng) : day(instant);
  const at = (instant: string): string => t("home:hero.when", { day: near(instant), time: clock.time(instant) });

  /** What a visit that waits for an answer asks, in a line. */
  const asking = (ask: Ask, visit: Appointment): string =>
    t(ask === "confirm-time" ? "visits:ask.set" : "visits:ask.gone", { day: day(visit.startAt), time: clock.time(visit.startAt) });

  return { lng, doctor, name, standing, day, near, at, asking };
}
