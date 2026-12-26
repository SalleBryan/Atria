/**
 * The moment a booking succeeds (FR-BKG-08): the time, who it is with, the
 * reference, and what happens next.
 *
 * What happens next is what Atria actually does: the confirmation email goes
 * now if there is an address, and the text reminder at the hospital's own lead
 * time, or a confirmation text straight away when the visit is sooner than
 * that (FR-REM-06).
 */

import { useTranslation } from "react-i18next";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";

import { Calendar, CheckMark, Clock, Info, Mail, Phone } from "../components/icons";
import { useTier } from "../layout/fit";
import { AddToCalendar } from "./AddToCalendar";
import { type Appointment, clock, join, reminderAt, useContact, usePatientData } from "./data";
import { useVisitWords } from "./visitWords";

export function Booked() {
  const { t } = useTranslation("findCare");
  const { t: tk } = useTranslation("findCare", { keyPrefix: "know" });
  const words = useVisitWords();
  const { id } = useParams();
  const location = useLocation();
  const { state } = usePatientData();
  const contact = useContact();
  const wide = useTier() !== "mobile";
  const passed = (location.state as { appointment?: Appointment } | null)?.appointment;
  if (state.status !== "ready") return null;
  const appointment = state.data.appointments.find((a) => a.appointmentId === id) ?? passed;
  if (!appointment) return <Navigate to="/visits" replace />;

  const joined = join(state.data, appointment);
  const { reference } = appointment;
  const reminder = reminderAt(appointment, state.data.reminderLeadHours);
  const next = [
    contact.email
      ? { icon: Mail, title: t("booked.email"), body: t("booked.emailBody") }
      : { icon: Info, title: t("booked.keep"), body: reference },
    ...(contact.phone
      ? [
          reminder
            ? { icon: Phone, title: t("booked.sms"), body: t("booked.smsAt", { day: words.day(reminder), time: clock.time(reminder) }) }
            : { icon: Phone, title: t("booked.smsNow"), body: t("booked.smsNowBody") },
        ]
      : []),
    { icon: Clock, title: tk("bring"), body: tk("bringBody") },
  ];

  return (
    <div className="my-visits booked" data-step="none">
      <div className="visit-list">
        <div className="visit-none">
          <section className="care-next visit-says visit-says-on" aria-labelledby="booked-title">
            <p className="care-eyebrow">{t("booked.tag").toUpperCase()}</p>
            <h1 id="booked-title" className="booked-when">
              {words.at(appointment.startAt)}
            </h1>
            <p className="care-who">{words.doctor(joined.clinician)}</p>
            <p className="care-where">
              {[joined.clinician?.specialty, joined.clinic?.name, joined.type?.name].filter(Boolean).join(" · ")}
              <br />
              {t("booked.reference", { reference })}
            </p>
            <div className="visit-start">
              <Link className="visit-yes" to={`/visits/${appointment.appointmentId}`}>
                {t("booked.view")}
              </Link>
              <AddToCalendar appointment={appointment} joined={joined} className="account-change rippled booked-add">
                <Calendar size={18} />
                {t("booked.calendar")}
              </AddToCalendar>
            </div>
            {wide && <span className="care-ring" aria-hidden="true" />}
            <span className="care-face booked-check" aria-hidden="true">
              <CheckMark size={wide ? 84 : 34} />
            </span>
          </section>
          <ul aria-label={t("booked.next")}>
            {next.map(({ icon: Icon, title, body }) => (
              <li key={title} className="visit-point">
                <span className="booked-point" aria-hidden="true">
                  <Icon size={22} />
                </span>
                <div>
                  {title}
                  <p>{body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
