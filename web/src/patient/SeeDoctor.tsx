/**
 * "See a doctor today" on Home: the outpatient queue, the most common need,
 * one tap away (FR-BKG-09).
 *
 * It says what is true at this moment, read from the same sessions the queue
 * page offers: a session open today, or the next one when today is full or
 * over. If they cannot be read it says so and still opens the queue page,
 * which reads them again. A patient who already holds a place today is taken
 * to that ticket. `short` says the places and the hours in one line, for a
 * phone's list.
 */

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { useRipples } from "../components/controls";
import { ChevronRight, Stethoscope } from "../components/icons";
import { clock, ticketWaits, usePatientData } from "./data";
import { dayShort } from "./homeText";
import { openUnits, queueUnits, useQueueSessions } from "./queueSessions";
import { msToNextEnd, placeToday, queueOffer } from "./queueToday";

const QUEUE = "/find-care/queue";

export function SeeDoctor({ short = false }: { short?: boolean }) {
  const { t, i18n } = useTranslation("home");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state } = usePatientData();
  const { start, layer } = useRipples();
  const data = state.status === "ready" ? state.data : undefined;
  // Every unit that may run a queue, and the sessions they offer.
  const units = useMemo(() => queueUnits(data), [data]);
  const { sessions, failed } = useQueueSessions(units);
  const [, setTick] = useState(0);

  // A page left open past a session's end stops offering it.
  useEffect(() => {
    const wait = msToNextEnd(sessions ?? []);
    if (wait === undefined) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), wait);
    return () => window.clearTimeout(timer);
  });

  // No unit runs a queue, so there is nothing to offer.
  if (!data || !units.length) return null;
  const several = openUnits(units, sessions ?? []).length > 1;

  const held = placeToday(data.appointments, sessions ?? []);
  const offer = sessions ? queueOffer(sessions) : undefined;

  let to = QUEUE;
  let title = t("doctor.title");
  let detail: string;
  let places: number | undefined;
  if (held) {
    to = `/visits/${held.appointmentId}`;
    title = t("doctor.held");
    detail = [
      t("hero.queue", { place: held.position ?? "" }),
      ticketWaits(held.state) ? t("row.arrive", { time: clock.time(held.startAt) }) : t(`state.${held.state}`),
    ].join(" · ");
  } else if (!offer) {
    detail = failed ? t("doctor.failed") : t("doctor.checking");
  } else if (offer.kind === "today") {
    const { session, started } = offer;
    title = t("doctor.titleToday");
    detail = t(started ? `doctor.running.${session.partOfDay}` : `doctor.coming.${session.partOfDay}`, {
      start: session.startTime,
      end: session.endTime,
    });
    places = session.remaining;
    if (short) {
      detail = t(started ? "doctor.leftUntil" : "doctor.leftFrom", { count: places, start: session.startTime, end: session.endTime });
      places = undefined;
    }
    if (several) {
      // The one described here is the one it opens on.
      to = `${QUEUE}?unit=${encodeURIComponent(session.clinicId)}`;
      detail = `${units.find((u) => u.unit.clinicId === session.clinicId)?.unit.name}. ${detail}`;
    }
  } else if (offer.kind === "later") {
    const { session, full } = offer;
    const when = {
      day: dayShort(`${session.sessionDate}T12:00:00Z`, lng),
      start: session.startTime,
      end: session.endTime,
    };
    detail = `${full ? t("doctor.todayFull") : t("doctor.todayOver")} ${t("doctor.next", when)}`;
  } else {
    detail = offer.kind === "full" ? t("doctor.allFull") : t("doctor.none");
  }

  return (
    <Link className="care-now glass-tile" to={to} onPointerDown={start}>
      {layer}
      <span className="care-now-icon" aria-hidden="true">
        <Stethoscope size={22} />
      </span>
      <span className="care-now-text">
        <span className="care-now-title">{title}</span>
        <span className="care-now-sub">{detail}</span>
      </span>
      {places !== undefined && <span className="care-now-places">{t("doctor.places", { count: places })}</span>}
      <span className="care-now-go" aria-hidden="true">
        <ChevronRight size={18} />
      </span>
    </Link>
  );
}
