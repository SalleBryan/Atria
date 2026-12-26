/**
 * Visits whose time no longer works, first on Home (FR-STF-10).
 *
 * The clinician became unavailable and nothing is moved for the patient, so
 * until they choose a new time they have no visit. One visit is told in a
 * sentence with one button; several are a list, each opening its own visit,
 * where the new times are offered (NewTimeOffer.tsx). A procedure is given its
 * time by the unit, so its button does not promise a choice (answers.ts).
 */

import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { useRipples } from "../components/controls";
import { Alert, ChevronRight } from "../components/icons";
import { askOf } from "./answers";
import { type Appointment, clinicianName, clock, join, usePatientData } from "./data";
import { dayShort } from "./homeText";

/** Rows before the rest are left to My visits, as Upcoming visits lists three. */
const ROWS = 3;

/** Every visit waiting for a new time, soonest first, including one whose old time went by today. */
export function needingNewTime(appointments: readonly Appointment[]): Appointment[] {
  return appointments.filter((a) => a.state === "DISRUPTED").sort((a, b) => a.startAt.localeCompare(b.startAt));
}

export function NewTimeNeeded({ visits }: { visits: Appointment[] }) {
  const { t, i18n } = useTranslation("home");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state } = usePatientData();
  const { start, layer } = useRipples();
  const [only] = visits;
  if (state.status !== "ready" || !only) return null;
  const several = visits.length > 1;
  const who = (visit: Appointment) => {
    const { clinician } = join(state.data, visit);
    return clinician ? clinicianName(clinician) : t("hero.yourClinician");
  };
  const chooses = (visit: Appointment) => askOf(visit, join(state.data, visit).type) !== "call-unit";
  const action = (visit: Appointment) => t(chooses(visit) ? "newTime.choose" : "newTime.see");
  const when = (visit: Appointment) => ({ day: dayShort(visit.startAt, lng), time: clock.time(visit.startAt) });

  return (
    <section className="needs-time" aria-labelledby="needs-time-title">
      <span className="needs-time-icon" aria-hidden="true">
        <Alert size={20} />
      </span>
      <div className="needs-time-text">
        <h2 id="needs-time-title">{!several && chooses(only) ? t("newTime.choose") : t("newTime.title", { count: visits.length })}</h2>
        <p>{several ? t("newTime.bodySeveral") : t("newTime.body", { doctor: who(only), ...when(only) })}</p>
      </div>
      {several ? (
        <ul className="needs-time-rows">
          {visits.slice(0, ROWS).map((visit) => (
            <li key={visit.appointmentId}>
              <Link className="needs-time-row" to={`/visits/${visit.appointmentId}`}>
                <span className="needs-time-row-text">
                  <span className="needs-time-who">{who(visit)}</span>
                  <span className="needs-time-was">{t("newTime.was", when(visit))}</span>
                </span>
                <span className="needs-time-choose">{action(visit)}</span>
                <ChevronRight size={16} />
              </Link>
            </li>
          ))}
          {visits.length > ROWS && (
            <li>
              <Link className="link needs-time-all" to="/visits">
                {t("newTime.all", { count: visits.length })}
              </Link>
            </li>
          )}
        </ul>
      ) : (
        <Link className="pill-button pill-primary needs-time-action" to={`/visits/${only.appointmentId}`} onPointerDown={start}>
          {layer}
          {t(chooses(only) ? "newTime.free" : "newTime.see")}
        </Link>
      )}
    </section>
  );
}
