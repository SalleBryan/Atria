/**
 * "Free today" on Home: the clinicians with an opening left today, soonest
 * first, as a row of faces to swipe through. The phone always has it; wider
 * screens show it to someone with nothing booked, for whom it is the next step.
 *
 * Each clinician's next free start comes from the same endpoint Find care
 * uses (FR-DIR-02), for the first specialist type, so an opening shown here
 * is one that can be booked, and is asked for only where it is shown. With none left it says nothing: Find care has the
 * days ahead, and narrowing by specialty is done there.
 */

import { type CSSProperties, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import { type Clinician, clock, clinicianName, initials, specialistTypes, usePatientData } from "./data";

/** Faces in the row before the rest are left to Find care. */
const SHOWN = 10;

export function AvailableToday() {
  const { t } = useTranslation("home");
  const { state } = usePatientData();
  const data = state.status === "ready" ? state.data : undefined;
  const [next, setNext] = useState<Record<string, string | null>>({});
  const today = clock.isoDate(new Date());

  useEffect(() => {
    if (!data) return;
    let live = true;
    for (const clinician of data.bookable) {
      // Asked per clinician, by the first visit their unit offers.
      const type = specialistTypes(data.types, clinician.clinicId)[0];
      if (!type) continue;
      api<{ slots: { startAt: string }[] }>(
        `/clinicians/${encodeURIComponent(clinician.clinicianProfileId)}/slots?date=${today}&typeId=${encodeURIComponent(type.appointmentTypeId)}`,
      )
        .then((found) => live && setNext((current) => ({ ...current, [clinician.clinicianProfileId]: found.slots[0]?.startAt ?? null })))
        .catch(() => live && setNext((current) => ({ ...current, [clinician.clinicianProfileId]: null })));
    }
    return () => {
      live = false;
    };
  }, [data, today]);

  const at = (clinician: Clinician) => String(next[clinician.clinicianProfileId]);
  const open = (data?.bookable ?? []).filter((c) => next[c.clinicianProfileId]).sort((a, b) => at(a).localeCompare(at(b)));
  if (!open.length) return null;

  return (
    <section className="free-today" aria-labelledby="free-today-title">
      <div className="care-head">
        <h2 id="free-today-title">{t("openings.title")}</h2>
        <Link className="link" to="/find-care">
          {t("seeAll")}
        </Link>
      </div>
      <ul>
        {open.slice(0, SHOWN).map((clinician, index) => (
          <li key={clinician.clinicianProfileId} style={{ "--i": index } as CSSProperties}>
            <Link
              to={`/find-care?clinician=${clinician.clinicianProfileId}`}
              aria-label={t("openings.label", {
                doctor: clinicianName(clinician),
                specialty: clinician.specialty ?? "",
                time: clock.time(at(clinician)),
              })}
            >
              <span className="free-face">{initials(clinician.givenName, clinician.familyName)}</span>
              <span className="free-name">{clinician.familyName}</span>
              <span className="free-time">{clock.time(at(clinician))}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
