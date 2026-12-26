/**
 * A queue ticket, and an old procedure request, as a patient reads them (FR-BKG-11, ADR 0026).
 *
 * A ticket shows the day and part of day, the facility, an arrival window,
 * the place as Nth of M, and that the patient is texted if the queue moves.
 * On the day, how many are ahead and when the patient is likely to be seen stand
 * beside the arrival window; before it they would only look live, so the ticket
 * says they are coming instead. No doctor is named: one is assigned at check-in. A request holds no time; it
 * says so, shows what was asked, and when declined, why.
 *
 * Both extend the visit detail's Rev A look (Visits.tsx): the hero with its
 * cells, the two inner cards and the activity timeline.
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { startPolling } from "../api/network";
import { Notice } from "../components/controls";
import { Alert, Bell, CheckMark, Clock, Close, Info, Mail } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { refusalOf, refusalText } from "../components/refusals";
import { type Appointment, clock, join, stateLabel, ticketWaits, useContact, usePatientData } from "./data";

interface SessionSummary {
  sessionId: string;
  issuedTickets: number;
  partOfDay: "MORNING" | "AFTERNOON" | "EVENING";
  status: string;
  startTime: string;
  endTime: string;
}

const PART: Record<SessionSummary["partOfDay"], string> = { MORNING: "Morning", AFTERNOON: "Afternoon", EVENING: "Evening" };

export function useSession(sessionId: string | null | undefined) {
  const [found, setFound] = useState<SessionSummary | null>(null);
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    api<SessionSummary>(`/sessions/${encodeURIComponent(sessionId)}`)
      .then((data) => live && setFound(data))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [sessionId]);
  return found;
}

/** How often a waiting patient's place is read again. */
const TICKET_REFRESH_MS = 30_000;

/** An early-call invitation to come sooner (ADR 0022 R4). Answering moves nobody. */
interface Invite {
  status: "open" | "accepted" | "declined" | "expired";
  expiresAt: string;
  answer: "YES" | "NO" | null;
  eta: string | null;
}

interface Outlook {
  /** The ticket itself, as it stands now: the list the page opened with may be older. */
  state?: string;
  position?: number | null;
  sessionStatus?: string;
  issuedTickets?: number;
  arrivalWindowStart?: string | null;
  arrivalWindowEnd?: string | null;
  ahead: number;
  expectedStartAt: string;
  next: boolean;
  /** How long after the arrival window a patient is still in time. */
  lateGraceMinutes?: number;
  invite?: Invite | null;
}

/**
 * The patient's own place, live: patients ahead and when they are likely to be seen.
 *
 * Read again every 30 seconds while the device is online and the tab is
 * showing; paused otherwise, and read at once when either ends (audit F16).
 * When a read fails the last answer stays, with the time it was true, so the
 * screen can say it may be out of date instead of showing nothing.
 *
 * Only the first read, and the first after the page is looked at again, says
 * that a person opened the ticket. The rest are the page asking by itself, and
 * must not call off the text that follows an unread notification (ADR 0024).
 */
export function useOutlook(appointmentId: string, active: boolean) {
  const [found, setFound] = useState<Outlook | null>(null);
  const [asOf, setAsOf] = useState<number | null>(null);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!active) return;
    let live = true;
    let looked = true;
    const back = () => {
      if (document.visibilityState === "visible") looked = true;
    };
    document.addEventListener("visibilitychange", back, { capture: true });
    const stop = startPolling(
      () =>
        api<Outlook>(`/appointments/${encodeURIComponent(appointmentId)}/ticket${looked ? "?opened=1" : ""}`).then(
          (data) => {
            looked = false;
            if (!live) return;
            setFound(data);
            setAsOf(Date.now());
            setStale(false);
          },
          (error: unknown) => {
            if (live) setStale(true);
            // Thrown on, so the poller backs off.
            throw error;
          },
        ),
      TICKET_REFRESH_MS,
      { immediate: true },
    );
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", back, { capture: true });
      stop();
    };
  }, [appointmentId, active]);
  return { found, asOf, stale };
}

/** The patient's answer to "can you come sooner?": a button, never a free-text reply. */
function InviteReply({ appointmentId, invite, onGone }: { appointmentId: string; invite: Invite; onGone: () => void }) {
  const { t } = useTranslation("visitPage");
  const [shown, setShown] = useState(invite);
  const [busy, setBusy] = useState<"YES" | "NO" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => setShown(invite), [invite]);

  async function answer(choice: "YES" | "NO") {
    setBusy(choice);
    setFailure(null);
    try {
      const done = await api<{ invite: Invite }>(`/appointments/${encodeURIComponent(appointmentId)}/invite-reply`, {
        method: "POST",
        json: { answer: choice },
      });
      setShown(done.invite);
    } catch (caught) {
      // Closed while they were deciding: trying again would never work.
      if (refusalOf(caught)) onGone();
      setFailure(refusalText(t, caught, "patient") ?? t("invite.failed"));
    } finally {
      setBusy(null);
    }
  }

  if (shown.status === "expired") return null;
  return (
    <div className="queue-invite" role="group" aria-label="A doctor is free sooner">
      {shown.status === "open" ? (
        <>
          <p className="queue-note">
            <Bell size={16} />A doctor is free sooner. Can you be at the desk by {clock.time(shown.expiresAt)}? Your place does not change
            whatever you answer.
          </p>
          <div className="queue-invite-actions">
            <button
              type="button"
              className="tonal-button"
              disabled={busy !== null}
              aria-busy={busy === "YES" || undefined}
              onClick={() => void answer("YES")}
            >
              {busy === "YES" ? <LoadingIndicator size={18} label="Sending" /> : null}
              Yes, I am coming
            </button>
            <button
              type="button"
              className="outline-button"
              disabled={busy !== null}
              aria-busy={busy === "NO" || undefined}
              onClick={() => void answer("NO")}
            >
              {busy === "NO" ? <LoadingIndicator size={18} label="Sending" /> : null}
              No, keep my place
            </button>
          </div>
          {failure && <p className="queue-note queue-note-declined">{failure}</p>}
        </>
      ) : shown.status === "accepted" ? (
        <p className="queue-note">
          <CheckMark size={16} />
          Thank you. We expect you by {clock.time(shown.eta ?? shown.expiresAt)}. Check in at the desk when you arrive.
        </p>
      ) : (
        <p className="queue-note">
          <CheckMark size={16} />
          Understood. Your place is unchanged.
        </p>
      )}
    </div>
  );
}

/** The day of a ticket against the hospital's own calendar. */
export function ticketDay(from: string, now = new Date()): "before" | "today" | "after" {
  const day = clock.isoDate(from);
  const today = clock.isoDate(now);
  return day === today ? "today" : day > today ? "before" : "after";
}

/** The live facts, as cells of the ticket's hero. */
function LiveCells({ outlook }: { outlook: Outlook }) {
  return (
    <>
      <div>
        <dt>AHEAD OF YOU</dt>
        <dd>
          {outlook.next ? "You are next" : outlook.ahead === 0 ? "No one" : outlook.ahead === 1 ? "1 patient" : `${outlook.ahead} patients`}
        </dd>
      </div>
      <div>
        <dt>SEEN AROUND</dt>
        <dd>{clock.time(outlook.expectedStartAt)}</dd>
      </div>
    </>
  );
}

export function TicketDetail({
  appointment: listed,
  actions,
  payment = null,
}: {
  appointment: Appointment;
  actions: React.ReactNode;
  /** The fee and how it can be paid, when there is one to show. */
  payment?: React.ReactNode;
}) {
  const { state, reload } = usePatientData();
  const { t } = useTranslation("visitPage");
  const contact = useContact();
  const session = useSession(listed.sessionId);
  const waitingNow = ticketWaits(listed.state) || listed.state === "ARRIVED";
  const { found: outlook, asOf, stale } = useOutlook(listed.appointmentId, waitingNow);
  // What the server says of this ticket now stands over the list it was opened
  // from, unless the list has been read again since.
  const newer = outlook && asOf !== null && asOf >= (state.status === "ready" ? (state.data.readAt ?? 0) : 0) ? outlook : null;
  const appointment: Appointment = newer
    ? {
        ...listed,
        state: newer.state ?? listed.state,
        position: newer.position ?? listed.position,
        arrivalWindowStart: newer.arrivalWindowStart ?? listed.arrivalWindowStart,
        arrivalWindowEnd: newer.arrivalWindowEnd ?? listed.arrivalWindowEnd,
      }
    : listed;
  const facts = (a: Appointment) => [a.state, a.position, a.arrivalWindowStart, a.arrivalWindowEnd].join("|");
  const moved = facts(appointment) === facts(listed) ? null : facts(appointment);
  // The list, Home and the buttons here follow, once for each change.
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (!moved || told.current === moved) return;
    told.current = moved;
    void reload();
  }, [moved, reload]);
  if (state.status !== "ready") return null;
  const { clinic, type } = join(state.data, appointment);
  const status = stateLabel(appointment.state);
  const waiting = ticketWaits(appointment.state);
  const cancelled = appointment.state.endsWith("CANCELLED");
  const checkedIn = ["ARRIVED", "IN_CONSULTATION"].includes(appointment.state);
  const from = appointment.arrivalWindowStart ?? appointment.startAt;
  const until = appointment.arrivalWindowEnd ?? appointment.endAt;
  const day = ticketDay(from);
  const live = waitingNow && day === "today" ? outlook : null;
  const place = session ? `${appointment.position} of ${newer?.issuedTickets ?? session.issuedTickets}` : appointment.position;
  // Closing gives every waiting place back; until that has reached this ticket, nobody is sent to the desk.
  const closed = waiting && newer?.sessionStatus === "CLOSED";

  return (
    <>
      <div className={`visit-hero${waiting ? "" : ` visit-hero-${status.tone}`}`}>
        <span className="hero-bloom" aria-hidden="true" />
        <span className="hero-tag">{waiting ? "PLACE IN THE QUEUE" : status.label.toUpperCase()}</span>
        <h2>{clock.long(from)}</h2>
        <p>
          {[type?.name ?? "General consultation", session ? `${PART[session.partOfDay]} session` : null, clinic?.name]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {waiting ? (
          <dl className={`visit-cells${live ? " visit-cells-live" : ""}`}>
            <div>
              <dt>ARRIVE FROM</dt>
              <dd>{clock.time(from)}</dd>
            </div>
            <div>
              <dt>UNTIL</dt>
              <dd>{clock.time(until)}</dd>
            </div>
            {live && <LiveCells outlook={live} />}
            <div>
              <dt>PLACE</dt>
              <dd>{place}</dd>
            </div>
            <div>
              <dt>REF</dt>
              <dd>{appointment.reference}</dd>
            </div>
          </dl>
        ) : live ? (
          <dl className="visit-cells">
            <LiveCells outlook={live} />
            <div>
              <dt>PLACE</dt>
              <dd>{place}</dd>
            </div>
            <div>
              <dt>REF</dt>
              <dd>{appointment.reference}</dd>
            </div>
          </dl>
        ) : (
          // A ticket that is no longer waiting gives no arrival instruction (audit F03).
          <dl className="visit-cells">
            <div>
              <dt>STATUS</dt>
              <dd>{status.label}</dd>
            </div>
            <div>
              <dt>{cancelled ? "WINDOW WAS" : "WINDOW"}</dt>
              <dd>{`${clock.time(from)} to ${clock.time(until)}`}</dd>
            </div>
            <div>
              <dt>REF</dt>
              <dd>{appointment.reference}</dd>
            </div>
          </dl>
        )}
        {live && asOf && (
          <p className="visit-live">
            <Clock size={14} />
            Estimated at {clock.time(new Date(asOf).toISOString())}. It updates here.
          </p>
        )}
      </div>

      <div className="visit-cols">
        <div className="visit-col">
          <section className="panel inner-card" aria-labelledby="queue-title">
            <h3 id="queue-title">{waiting ? "Your place" : "This booking"}</h3>
            <p className="queue-note">
              <Clock size={16} />
              {closed
                ? t("ticketClosed")
                : waiting
                  ? `Come to the ${clinic?.name ?? "outpatient"} desk between ${clock.time(from)} and ${clock.time(until)}. A doctor is assigned when you check in.`
                  : cancelled
                    ? "You no longer have a place in this queue, and you do not need to come for this booking. Take a new place from Find care if you still want to be seen."
                    : checkedIn
                      ? "You are checked in. A doctor is assigned from the queue as one becomes free."
                      : "This visit is closed. It stays in your history."}
            </p>
            {stale && live && asOf ? (
              <Notice tone="info">
                We could not refresh your place. It was last updated at {clock.time(new Date(asOf).toISOString())} and may have changed. We
                keep trying, and come to the desk as planned if you are unsure.
              </Notice>
            ) : null}
            {waiting && outlook?.lateGraceMinutes !== undefined ? (
              <p className="queue-note">
                <Info size={16} />
                {t("ticketLate", { count: outlook.lateGraceMinutes })}
              </p>
            ) : null}
            {waiting && day === "before" ? (
              <p className="queue-note">
                <Bell size={16} />
                On the day, this page shows how many are ahead of you and when you are likely to be seen.
              </p>
            ) : null}
            {outlook?.invite && waiting && !closed ? (
              <InviteReply appointmentId={appointment.appointmentId} invite={outlook.invite} onGone={() => void reload()} />
            ) : null}
            <dl className="facts-list">
              <div>
                <dt>Unit</dt>
                <dd>{clinic?.name ?? "Not listed"}</dd>
              </div>
              <div>
                <dt>Address</dt>
                <dd>{clinic?.address ?? "Ask the desk"}</dd>
              </div>
              <div>
                <dt>Session</dt>
                <dd>{session ? `${session.startTime} to ${session.endTime}` : "Loading"}</dd>
              </div>
              {waiting ? (
                <div>
                  <dt>If the queue moves</dt>
                  <dd>{contact.phone ? "We text you a new arrival time" : "The new arrival time shows here"}</dd>
                </div>
              ) : null}
            </dl>
          </section>
          {payment}
        </div>

        <section className="panel inner-card" aria-labelledby="ticket-activity">
          <h3 id="ticket-activity">Activity</h3>
          <ol className="timeline">
            <li>
              <span className="timeline-dot dot-done">
                <CheckMark size={11} />
              </span>
              <span>
                <span className="timeline-title">Place taken, number {appointment.position}</span>
                <span className="timeline-sub">
                  {clock.day(appointment.createdAt)}, {clock.time(appointment.createdAt)}
                </span>
              </span>
            </li>
            {contact.email && (
              <li>
                <span className="timeline-dot dot-blue-tint">
                  <Mail size={11} />
                </span>
                <span>
                  <span className="timeline-title">Confirmation email sent</span>
                  <span className="timeline-sub">With your arrival window</span>
                </span>
              </li>
            )}
            {appointment.state.endsWith("CANCELLED") ? (
              <li>
                <span className="timeline-dot dot-red">
                  <Close size={11} />
                </span>
                <span>
                  <span className="timeline-title">{status.label}</span>
                  <span className="timeline-sub">Your place was given back to the queue</span>
                </span>
              </li>
            ) : (
              <li>
                <span className="timeline-dot dot-amber-tint">
                  <Bell size={11} />
                </span>
                <span>
                  <span className="timeline-title">{waiting ? "Watching the queue for you" : status.label}</span>
                  <span className="timeline-sub">
                    {waiting
                      ? contact.phone
                        ? "An SMS if your arrival time moves, and a reminder before the day"
                        : "This page follows your arrival time"
                      : appointment.state === "NO_SHOW"
                        ? "No arrival was recorded for this place"
                        : "Thank you for coming"}
                  </span>
                </span>
              </li>
            )}
          </ol>
          {actions}
        </section>
      </div>
    </>
  );
}

/** A procedure asked for before requests were withdrawn (ADR 0026): closed, whether or not the unit answered. */
export function RequestDetail({ appointment, actions }: { appointment: Appointment; actions: React.ReactNode }) {
  const { state } = usePatientData();
  if (state.status !== "ready") return null;
  const { clinic, type } = join(state.data, appointment);
  const status = stateLabel(appointment.state);
  const declined = appointment.state === "DECLINED";

  return (
    <>
      <div className={`visit-hero visit-hero-${declined ? "cancelled" : "neutral"}`}>
        <span className="hero-bloom" aria-hidden="true" />
        <span className="hero-tag">{declined ? "NOT SCHEDULED" : "CLOSED"}</span>
        <h2>{type?.name ?? "Procedure"}</h2>
        <p>{[clinic?.name, `asked on ${clock.day(appointment.createdAt)}`].filter(Boolean).join(" · ")}</p>
        <dl className="visit-cells">
          <div>
            <dt>STATUS</dt>
            <dd>{status.label}</dd>
          </div>
          <div>
            <dt>TIME</dt>
            <dd>None</dd>
          </div>
          <div>
            <dt>REF</dt>
            <dd>{appointment.reference}</dd>
          </div>
        </dl>
      </div>

      <div className="visit-cols">
        <section className="panel inner-card" aria-labelledby="request-title">
          <h3 id="request-title">Your request</h3>
          {declined ? (
            <p className="queue-note queue-note-declined">
              <Alert size={16} />
              {appointment.declineReason ?? "The unit could not schedule this."} A doctor can talk it through with you.
            </p>
          ) : (
            <p className="queue-note">
              <Clock size={16} />
              No time was set for this, and procedures are no longer asked for here. See a doctor: if you need it, the hospital books it for
              you.
            </p>
          )}
          <dl className="facts-list">
            <div>
              <dt>Unit</dt>
              <dd>{clinic?.name ?? "Not listed"}</dd>
            </div>
            <div>
              <dt>What you wrote</dt>
              <dd>{appointment.requestNote ?? "Nothing added"}</dd>
            </div>
          </dl>
          {actions}
        </section>
      </div>
    </>
  );
}
