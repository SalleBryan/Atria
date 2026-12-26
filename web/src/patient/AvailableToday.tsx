/**
 * "Free today" on Home: the clinicians with an opening left today, soonest
 * first, as a row of faces to swipe through. The phone always has it; wider
 * screens show it to someone with nothing booked, for whom it is the next step.
 *
 * Each clinician's next free start comes from the same endpoint Find care
 * uses (FR-DIR-02), for the first specialist type, so an opening shown here
 * is one that can be booked, and is asked for only where it is shown. With
 * none left it says nothing: Find care has the days ahead, and narrowing by
 * specialty is done there. When none of them could be read it says that.
 *
 * `useFreeToday` reads them for the page, which says the first free time where
 * a specialist is chosen too.
 */

import { type CSSProperties, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import { useOnReconnect } from "../api/network";
import { Notice } from "../components/controls";
import { type Clinician, clock, clinicianName, initials, specialistTypes, usePatientData } from "./data";

/** Faces in the row before the rest are left to Find care. */
const SHOWN = 10;

export interface FreeToday {
  /** Who can be booked today, soonest first. */
  open: { clinician: Clinician; at: string }[];
  /** Nobody's times could be read. */
  unread: boolean;
  again: () => void;
}

/** Today's next free time of everyone who takes bookings; asked for only while `wanted`. */
export function useFreeToday(wanted: boolean): FreeToday {
  const { state } = usePatientData();
  const data = state.status === "ready" ? state.data : undefined;
  const [next, setNext] = useState<Record<string, string | null>>({});
  const [unread, setUnread] = useState<string[]>([]);
  const [again, setAgain] = useState(0);
  useOnReconnect(() => setAgain((n) => n + 1));
  const today = clock.isoDate(new Date());

  useEffect(() => {
    if (!data || !wanted) return;
    let live = true;
    setUnread([]);
    for (const clinician of data.bookable) {
      // Asked per clinician, by the first visit their unit offers.
      const type = specialistTypes(data.types, clinician.clinicId)[0];
      if (!type) continue;
      api<{ slots: { startAt: string }[] }>(
        `/clinicians/${encodeURIComponent(clinician.clinicianProfileId)}/slots?date=${today}&typeId=${encodeURIComponent(type.appointmentTypeId)}`,
      )
        .then((found) => {
          // Read here, so a reply that makes no sense counts as unread.
          const first = found.slots[0]?.startAt ?? null;
          if (live) setNext((current) => ({ ...current, [clinician.clinicianProfileId]: first }));
        })
        .catch(() => live && setUnread((current) => [...current, clinician.clinicianProfileId]));
    }
    return () => {
      live = false;
    };
  }, [data, today, again, wanted]);

  // Shown once everyone has answered: a row that sorts itself again as each
  // answer arrives carries the reader along with it.
  const asked = wanted ? (data?.bookable ?? []).filter((c) => specialistTypes(data?.types ?? [], c.clinicId).length) : [];
  const answered = asked.every((c) => next[c.clinicianProfileId] !== undefined || unread.includes(c.clinicianProfileId));
  const open = (answered ? asked : [])
    .flatMap((clinician) => {
      const at = next[clinician.clinicianProfileId];
      return at ? [{ clinician, at }] : [];
    })
    .sort((a, b) => a.at.localeCompare(b.at));
  return {
    open,
    // Said only when nothing at all came back: one clinician missing from the row misleads nobody.
    unread: asked.length > 0 && unread.length >= asked.length,
    again: () => setAgain((n) => n + 1),
  };
}

export function AvailableToday({ free: { open, unread, again } }: { free: FreeToday }) {
  const { t } = useTranslation("home");
  if (!open.length) {
    if (!unread) return null;
    return (
      <Notice tone="info">
        {t("openings.unread")}{" "}
        <button type="button" className="link" onClick={again}>
          {t("tryAgain")}
        </button>
      </Notice>
    );
  }

  return (
    <section className="free-today" aria-labelledby="free-today-title">
      <div className="care-head">
        <h2 id="free-today-title">{t("openings.title")}</h2>
        <Link className="link" to="/find-care">
          {t("seeAll")}
        </Link>
      </div>
      <ul>
        {open.slice(0, SHOWN).map(({ clinician, at }, index) => (
          <li key={clinician.clinicianProfileId} style={{ "--i": index } as CSSProperties}>
            <Link
              to={`/find-care?clinician=${clinician.clinicianProfileId}`}
              aria-label={t("openings.label", {
                doctor: clinicianName(clinician),
                specialty: clinician.specialty ?? "",
                time: clock.time(at),
              })}
            >
              <span className="free-face">{initials(clinician.givenName, clinician.familyName)}</span>
              <span className="free-name">{clinician.familyName}</span>
              <span className="free-time">{clock.time(at)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
