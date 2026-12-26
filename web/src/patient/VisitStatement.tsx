/**
 * A visit said as one statement, as on Home: when, with whom and where. Its
 * colour tells how the visit stands before a word is read. Blue is going
 * ahead, amber waits for the patient, and pale is over or off.
 */

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { RippleButton, useRipples } from "../components/controls";
import { Calendar, Close, Pin, Repeat } from "../components/icons";
import { AddToCalendar } from "./AddToCalendar";
import { type Appointment, directionsTo, type join } from "./data";

export type Standing = "on" | "ask" | "off";

export function VisitStatement({
  standing,
  tag,
  title,
  who,
  where,
  face,
  children,
}: {
  standing: Standing;
  tag: string;
  title: string;
  who?: string;
  where?: string;
  /** In the shape beside the words: the doctor's initials, or the place. */
  face?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className={`care-next visit-says visit-says-${standing}`} aria-labelledby="visit-title">
      <p className="care-eyebrow">{tag.toUpperCase()}</p>
      <h2 id="visit-title">{title}</h2>
      {who && <p className="care-who">{who}</p>}
      {where && <p className="care-where">{where}</p>}
      {children}
      {face != null && standing === "on" && (
        <>
          <span className="care-ring" aria-hidden="true" />
          <span className="care-face" aria-hidden="true">
            {face}
          </span>
        </>
      )}
    </section>
  );
}

/** What can be done about a visit: a row of keys on a phone, named under each, and a line of buttons on a wider screen. */
export function VisitKeys({
  appointment,
  joined,
  going,
  onMove,
  onCancel,
}: {
  appointment: Appointment;
  joined: ReturnType<typeof join>;
  /** Still to come to: the way there and the calendar are of use. */
  going: boolean;
  onMove?: () => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation("visits");
  const { start, layer } = useRipples();
  const { clinic } = joined;
  const ticket = Boolean(appointment.sessionId);
  if (!going && !onMove && !onCancel) return null;
  const words = (key: string) => (
    <>
      <span className="visit-key-full">{t(`do.${key}`)}</span>
      <span className="visit-key-short" aria-hidden="true">
        {t(`do.${key}Short`)}
      </span>
    </>
  );
  return (
    <div className="visit-keys" role="group" aria-label={t("do.label")}>
      {onMove && (
        <RippleButton className="visit-key" aria-label={t("do.move")} onClick={onMove}>
          <span className="visit-key-icon" aria-hidden="true">
            <Repeat size={20} />
          </span>
          {words("move")}
        </RippleButton>
      )}
      {going && clinic?.address && (
        <a
          className="visit-key rippled"
          aria-label={t("do.directions")}
          href={directionsTo(clinic)}
          target="_blank"
          rel="noreferrer"
          onPointerDown={start}
        >
          {layer}
          <span className="visit-key-icon" aria-hidden="true">
            <Pin size={20} />
          </span>
          {words("directions")}
        </a>
      )}
      {going && (
        <AddToCalendar appointment={appointment} joined={joined} className="visit-key rippled" label={t("do.calendar")}>
          <span className="visit-key-icon" aria-hidden="true">
            <Calendar size={20} />
          </span>
          {words("calendar")}
        </AddToCalendar>
      )}
      {onCancel && (
        <RippleButton className="visit-key visit-key-off" aria-label={t(ticket ? "do.giveUp" : "do.cancel")} onClick={onCancel}>
          <span className="visit-key-icon" aria-hidden="true">
            <Close size={20} />
          </span>
          {words(ticket ? "giveUp" : "cancel")}
        </RippleButton>
      )}
    </div>
  );
}
