/**
 * "Desktop · Booked" (141:2): the moment a booking succeeds.
 *
 * It covers the whole app, as the frame does, over the shell that stays
 * mounted beneath it. What happens next is what Atria actually does: the
 * confirmation email goes now if there is an address, and the text reminder at
 * the hospital's own lead time, or a confirmation text straight away when the
 * visit is sooner than that (FR-REM-06). The frame's "Remind me 2h before instead" is a reminder
 * preference, which is Phase 2, so the first action is to see the visit; and
 * the ticket shows the visit's kind where the frame shows a fee.
 */

import { Link, Navigate, useLocation, useParams } from "react-router-dom";

import { Calendar, CheckMark, Clock, Mail, User } from "../components/icons";
import { type Appointment, clinicianName, clock, initials, join, reminderAt, stateLabel, useContact, usePatientData } from "./data";
import { AddToCalendar } from "./AddToCalendar";

export function Booked() {
  const { id } = useParams();
  const location = useLocation();
  const { state } = usePatientData();
  const contact = useContact();
  const passed = (location.state as { appointment?: Appointment } | null)?.appointment;
  if (state.status !== "ready") return null;
  const appointment = state.data.appointments.find((a) => a.appointmentId === id) ?? passed;
  if (!appointment) return <Navigate to="/visits" replace />;

  const joined = join(state.data, appointment);
  const minutes = (joined.type?.durationUnits ?? 0) * state.data.gridUnitMinutes;
  const lead = state.data.reminderLeadHours;
  const reminder = reminderAt(appointment, lead);

  return (
    <div className="booked-screen" role="dialog" aria-labelledby="booked-title">
      {/* Clipped to the screen, so the light never gives it anything to scroll to. */}
      <span className="orb-layer" aria-hidden="true">
        <span className="orb booked-orb-a" />
        <span className="orb booked-orb-b" />
      </span>
      <div className="booked-copy">
        <span className="booked-tile" aria-hidden="true">
          <CheckMark size={40} />
        </span>
        <h1 id="booked-title">You are booked.</h1>
        <p className="booked-lede">
          {contact.email ? "A confirmation is on its way to your email address." : `Keep your reference: ${appointment.reference}.`}
        </p>

        <div className="booked-next">
          <p className="booked-next-title">What happens next</p>
          <ol>
            {contact.email && (
              <li>
                <span className="booked-dot dot-done">
                  <Mail size={12} />
                </span>
                <span>
                  <span className="booked-step">Confirmation email</span>
                  <span className="booked-step-sub">Sent now, with your reference {appointment.reference}</span>
                </span>
              </li>
            )}
            <li>
              <span className="booked-dot dot-amber">
                <Clock size={12} />
              </span>
              <span>
                <span className="booked-step">{reminder ? "SMS reminder" : "SMS confirmation"}</span>
                <span className="booked-step-sub">
                  {reminder
                    ? `${clock.day(reminder)}, ${clock.time(reminder)} · ${lead} ${lead === 1 ? "hour" : "hours"} before`
                    : `Sent now, as the visit is less than ${lead} hours away`}
                </span>
              </span>
            </li>
            <li>
              <span className="booked-dot dot-blue">
                <User size={12} />
              </span>
              <span>
                <span className="booked-step">Arrive 10 minutes early</span>
                <span className="booked-step-sub">Bring your ID and any referral letter</span>
              </span>
            </li>
          </ol>
        </div>

        <div className="booked-actions">
          <Link className="booked-button booked-solid" to={`/visits/${appointment.appointmentId}`}>
            View my visit
          </Link>
          <AddToCalendar appointment={appointment} joined={joined} className="booked-button">
            <Calendar size={15} />
            Add to calendar
          </AddToCalendar>
          <Link className="booked-button" to="/home">
            Done
          </Link>
        </div>
      </div>

      <article className="ticket" aria-label="Your booking">
        <header className="ticket-head">
          <span className="ticket-avatar" aria-hidden="true">
            {initials(joined.clinician?.givenName, joined.clinician?.familyName)}
          </span>
          <span>
            <span className="ticket-name">{clinicianName(joined.clinician)}</span>
            <span className="ticket-sub">{[joined.clinician?.specialty, joined.clinic?.name].filter(Boolean).join(" · ")}</span>
          </span>
        </header>
        <dl className="ticket-grid">
          <div>
            <dt>DATE</dt>
            <dd>{clock.day(appointment.startAt)}</dd>
          </div>
          <div>
            <dt>TIME</dt>
            <dd>
              {clock.time(appointment.startAt)} to {clock.time(appointment.endAt)}
            </dd>
          </div>
          <div>
            <dt>WHERE</dt>
            <dd>{joined.clinic?.name ?? "The clinic"}</dd>
          </div>
          <div>
            <dt>DURATION</dt>
            <dd>{minutes} minutes</dd>
          </div>
          <div className="ticket-wide">
            <dt>VISIT</dt>
            <dd>{joined.type?.name ?? "Consultation"}</dd>
          </div>
        </dl>
        <footer className="ticket-foot">
          <span className="ticket-ref">{appointment.reference}</span>
          <span className="chip chip-confirmed">{stateLabel(appointment.state).label}</span>
        </footer>
      </article>
    </div>
  );
}
