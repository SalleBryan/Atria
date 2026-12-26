/**
 * Seeing a doctor in the outpatient queue (FR-BKG-09, FR-BKG-11).
 *
 * The general line is a place in a session, not a time with a named doctor:
 * the patient chooses a day and a part of the day, the server gives the next
 * place, and the ticket shows when to arrive.
 *
 * It extends Find care's Rev A look: the glass panel, its header, Find care's
 * day chips, the platform's pickers and the booking dock.
 */

import { type FormEvent, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import { describeFailure } from "../api/failure";
import { Notice, useRipples } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { FailureNotice } from "../components/FailureNotice";
import { ArrowLeft, ChevronRight, Clock, Info, Users } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingPane } from "../components/LoadingPane";
import { refusalText } from "../components/refusals";
import { type Appointment, type AppointmentType, clock, feeText, hoursText, useContact, usePatientData } from "./data";
import { nextPlaces, openUnits, PART, queueUnits, sessionWhen, useQueueSessions } from "./queueSessions";

function sentence(text: string): string {
  const trimmed = text.trim();
  const capitalised = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capitalised) ? capitalised : `${capitalised}.`;
}

/**
 * What taking a place means and what it costs. The fee and "nothing is charged
 * now" are always in view; the rest opens under them, so the choice of a day
 * starts near the top of a phone. Whether the hospital takes mobile money is
 * known only once a ticket exists, so this says where it would appear and
 * never promises it (ADR 0023).
 */
function QueueFacts({ type }: { type: AppointmentType | undefined }) {
  const fee = feeText(type);
  const { phone } = useContact();
  const [open, setOpen] = useState(false);
  const { start, layer } = useRipples();
  const id = useId();
  return (
    <div className={`queue-facts${open ? " queue-facts-open" : ""}`}>
      <button
        type="button"
        className="queue-facts-head"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        onPointerDown={start}
      >
        {layer}
        <Info size={17} />
        <span className="queue-facts-text">
          <span className="queue-facts-title">{fee ? `Visit fee ${fee}` : "The desk tells you the visit fee"}</span>
          <span className="queue-facts-sub">Nothing is charged now. See how it works.</span>
        </span>
        <span className="queue-facts-turn">
          <ChevronRight size={16} />
        </span>
      </button>
      <div className="queue-facts-more" id={id}>
        <ul>
          <li>
            <Users size={17} />
            Take a place in a session. You are told when to arrive, and a doctor sees you in the order places were taken.{" "}
            {phone ? "We text you if the queue moves." : "Your ticket shows if the queue moves."}
          </li>
          {type?.cancellationWindowMinutes ? (
            <li>
              <Clock size={17} />
              You can give up your place free of charge until {hoursText(type.cancellationWindowMinutes)} before your arrival time. After
              that it is recorded as late.
            </li>
          ) : null}
          <li>
            <Info size={17} />
            You can pay the fee at the hospital. If this hospital takes mobile money, you will see that choice on your ticket after you take
            a place.
          </li>
        </ul>
      </div>
    </div>
  );
}

export function JoinQueue() {
  const { state, reload } = usePatientData();
  const navigate = useNavigate();
  const { t: tv } = useTranslation("visitPage");
  const data = state.status === "ready" ? state.data : undefined;
  const units = useMemo(() => queueUnits(data), [data]);
  const { sessions: every, failed, refresh } = useQueueSessions(units);
  // The unit is only a question when more than one has published sessions.
  const [params, setParams] = useSearchParams();
  const open = useMemo(() => openUnits(units, every ?? []), [units, every]);
  const soonest = useMemo(() => nextPlaces(every ?? [])?.clinicId, [every]);
  const at = (id: string | null | undefined) => open.find(({ unit: u }) => u.clinicId === id);
  const found = at(params.get("unit")) ?? at(soonest) ?? open[0] ?? units[0];
  const unit = found?.unit;
  const sessions = useMemo(() => every && every.filter((s) => s.clinicId === unit?.clinicId), [every, unit?.clinicId]);
  const [picked, setPicked] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { start, layer } = useRipples();

  const next = useMemo(() => nextPlaces(sessions ?? []), [sessions]);
  // The first day with a place is chosen for the patient; they can move it.
  const day = picked ?? next?.sessionDate ?? null;

  const days = useMemo(() => [...new Set((sessions ?? []).map((s) => s.sessionDate))], [sessions]);
  const onDay = (sessions ?? []).filter((s) => s.sessionDate === day);
  // A session that filled up while it was being chosen is no longer a choice.
  const session = onDay.find((s) => s.sessionId === chosen && s.remaining > 0);
  const today = clock.isoDate(new Date());

  async function take(event: FormEvent) {
    event.preventDefault();
    if (!session) return;
    setBusy(true);
    setFailure(null);
    try {
      const made = await api<Appointment>(`/sessions/${encodeURIComponent(session.sessionId)}/tickets`, { method: "POST" });
      await reload();
      navigate(`/visits/${made.appointmentId}`);
    } catch (caught) {
      const failed = describeFailure(caught, { write: true });
      const refused = refusalText(tv, caught, "patient");
      setFailure(
        failed.outcomeUnknown
          ? `${failed.text} Look in My visits before you try again, so you do not take two places.`
          : failed.kind === "offline" || failed.kind === "server"
            ? `${failed.text} No place was taken. Your choice is kept.`
            : `${refused ?? sentence(failed.text)} No place was taken.`,
      );
      setBusy(false);
      // The places left may be why it was refused.
      refresh();
    }
  }

  return (
    <div className="find-care queue-page">
      <form className="find-list glass queue-panel" aria-labelledby="queue-title" onSubmit={take}>
        <header className="find-head">
          <Link to="/find-care" className="square-button" aria-label="Back to Find care">
            <ArrowLeft size={16} />
          </Link>
          <div>
            <h1 id="queue-title">See a doctor</h1>
            <p>{unit ? `A general consultation at the ${unit.name}` : "A general consultation"}</p>
          </div>
        </header>
        {unit && <QueueFacts type={found?.type} />}
        {open.length > 1 && (
          <>
            <p className="dialog-label">{tv("queueUnit")}</p>
            <div className="chips" role="radiogroup" aria-label={tv("queueUnit")}>
              {open.map(({ unit: u }) => (
                <button
                  key={u.clinicId}
                  type="button"
                  role="radio"
                  aria-checked={u.clinicId === unit?.clinicId}
                  className={`chip-choice${u.clinicId === unit?.clinicId ? " chip-on" : ""}`}
                  onClick={() => {
                    setParams({ unit: u.clinicId }, { replace: true });
                    setPicked(null);
                    setChosen(null);
                  }}
                >
                  {u.name}
                </button>
              ))}
            </div>
          </>
        )}

        {state.status === "failed" ? (
          <FailureNotice message={state.message} onRetry={() => void reload()} />
        ) : !unit ? (
          state.status === "ready" && state.data.incomplete ? (
            <FailureNotice message={tv("directoryUnread")} onRetry={() => void reload()} />
          ) : state.status === "ready" ? (
            <Notice tone="info">No unit runs a queue at the moment.</Notice>
          ) : (
            <LoadingPane label="Loading" />
          )
        ) : sessions === null && failed ? (
          <FailureNotice message="The sessions could not be loaded. Check your connection." onRetry={refresh} />
        ) : sessions === null ? (
          <LoadingPane label="Loading sessions" />
        ) : !days.length ? (
          <p className="today-empty">No sessions are published for the next two weeks yet. The desk can add you when you arrive.</p>
        ) : (
          <>
            {next?.sessionDate !== today && (
              <p className="queue-next" role="status">
                <Clock size={15} />
                {next
                  ? `${days.includes(today) ? "Today is full" : "No more places today"}. The next places are ${sessionWhen(next)}.`
                  : "Every published session is full. Look again later, or ask the desk."}
              </p>
            )}
            <div className="queue-day-head">
              <p className="dialog-label">DAY</p>
              <DatePickerMenu
                value={day ?? days[0]}
                minDate={days[0]}
                maxDate={days[days.length - 1]}
                label="Pick a date"
                onChange={(chosenDate) => {
                  setPicked(chosenDate);
                  setChosen(null);
                }}
              />
            </div>
            <div className="days" role="radiogroup" aria-label="Day">
              {(day && !days.slice(0, 7).includes(day) ? [day, ...days.filter((d) => d !== day)] : days).slice(0, 7).map((date) => {
                const held = sessions.filter((s) => s.sessionDate === date);
                const places = held.reduce((n, s) => n + s.remaining, 0);
                const on = date === day;
                return (
                  <button
                    key={date}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={!places}
                    className={`day${on ? " day-on" : ""}${places ? "" : " day-closed"}`}
                    onClick={() => {
                      setPicked(date);
                      setChosen(null);
                    }}
                  >
                    <span className="day-name">{clock.weekday(`${date}T12:00:00Z`)}</span>
                    <span className="day-number">{Number(date.slice(8))}</span>
                    <span className="day-free">
                      {places ? `${places} ${places === 1 ? "place" : "places"}` : held.length ? "Full" : "None"}
                    </span>
                  </button>
                );
              })}
            </div>
            {day && <p className="dialog-label queue-part-label">PART OF THE DAY</p>}
            {day && !onDay.length && <p className="queue-none">No session is published for this day. Choose another day.</p>}
            <ul className="queue-sessions" role="radiogroup" aria-label="Session">
              {onDay.map((s) => {
                const on = s.sessionId === chosen;
                return (
                  <li key={s.sessionId}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={!s.remaining}
                      className={`queue-session${on ? " queue-session-on" : ""}`}
                      onClick={() => {
                        setPicked(s.sessionDate);
                        setChosen(s.sessionId);
                      }}
                    >
                      <span className="queue-session-part">{PART[s.partOfDay]}</span>
                      <span className="queue-session-time">
                        <Clock size={14} />
                        {s.startTime} to {s.endTime}
                      </span>
                      <span className={`chip ${s.remaining ? "chip-confirmed" : "chip-neutral"}`}>
                        {s.remaining ? `${s.remaining} of ${s.capacity} places left` : "Full"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <div className="dock queue-dock">
          {failure && <Notice tone="error">{failure}</Notice>}
          <div className="dock-row">
            <span className="dock-selection" aria-live="polite">
              <span className="dock-label">{session ? "Your place" : "No session chosen"}</span>
              <span className="dock-title">
                {session
                  ? `${clock.day(`${session.sessionDate}T12:00:00Z`)}, ${PART[session.partOfDay].toLowerCase()}, place ${session.issuedTickets + 1}`
                  : "Choose a day and a part of the day"}
              </span>
            </span>
            <button
              type="submit"
              className="dock-button"
              disabled={!session || busy}
              aria-busy={busy || undefined}
              onPointerDown={session && !busy ? start : undefined}
            >
              {layer}
              {busy ? <LoadingIndicator size={20} label="Taking a place" /> : null}
              {busy ? "Taking a place" : "Take a place"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
