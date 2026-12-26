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
 * Both read as any other visit does (VisitDetail.tsx): a statement, what can
 * be done, then a card each for the rest.
 */

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import { startPolling } from "../api/network";
import { Notice, RippleButton } from "../components/controls";
import { Bell, CheckMark, Clock, Close, Info, Mail } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { refusalOf, refusalText } from "../components/refusals";
import { type Appointment, clock, join, ticketWaits, useContact, usePatientData, whereInside } from "./data";
import { VisitKeys, VisitStatement } from "./VisitStatement";
import { useVisitWords } from "./visitWords";

interface SessionSummary {
  sessionId: string;
  issuedTickets: number;
  partOfDay: "MORNING" | "AFTERNOON" | "EVENING";
  status: string;
  startTime: string;
  endTime: string;
}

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
  const { t } = useTranslation("visits");
  const { t: tv } = useTranslation("visitPage");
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
      setFailure(refusalText(tv, caught, "patient") ?? tv("invite.failed"));
    } finally {
      setBusy(null);
    }
  }

  if (shown.status === "expired") return null;
  return (
    <section className="visit-card visit-invite" aria-labelledby="invite-title">
      <h3 id="invite-title">{t("invite.title")}</h3>
      {shown.status === "open" ? (
        <>
          <p className="visit-say">{t("invite.body", { time: clock.time(shown.expiresAt) })}</p>
          <div className="visit-invite-answers">
            {(["YES", "NO"] as const).map((choice) => (
              <RippleButton
                key={choice}
                className={choice === "YES" ? "visit-yes" : "account-change"}
                disabled={busy !== null}
                aria-busy={busy === choice || undefined}
                onClick={() => void answer(choice)}
              >
                {busy === choice ? <LoadingIndicator size={18} label={t("invite.sending")} /> : null}
                {t(choice === "YES" ? "invite.yes" : "invite.no")}
              </RippleButton>
            ))}
          </div>
          {failure && <Notice tone="error">{failure}</Notice>}
        </>
      ) : (
        <p className="visit-line-note">
          <CheckMark size={18} />
          {shown.status === "accepted" ? t("invite.expected", { time: clock.time(shown.eta ?? shown.expiresAt) }) : t("invite.kept")}
        </p>
      )}
    </section>
  );
}

/** The day of a ticket against the hospital's own calendar. */
export function ticketDay(from: string, now = new Date()): "before" | "today" | "after" {
  const day = clock.isoDate(from);
  const today = clock.isoDate(now);
  return day === today ? "today" : day > today ? "before" : "after";
}

export function TicketDetail({
  appointment: listed,
  payment = null,
  onCancel,
}: {
  appointment: Appointment;
  /** The fee and how it can be paid, when there is one to show. */
  payment?: ReactNode;
  onCancel: () => void;
}) {
  const { t } = useTranslation("visits");
  const words = useVisitWords();
  const { state, reload } = usePatientData();
  const { t: tv } = useTranslation("visitPage");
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
  const joined = join(state.data, appointment);
  const { clinic, type } = joined;
  const status = words.standing(appointment, state.data);
  const waiting = ticketWaits(appointment.state);
  const cancelled = appointment.state.endsWith("CANCELLED");
  const checkedIn = ["ARRIVED", "IN_CONSULTATION"].includes(appointment.state);
  const from = appointment.arrivalWindowStart ?? appointment.startAt;
  const until = appointment.arrivalWindowEnd ?? appointment.endAt;
  const range = { from: clock.time(from), to: clock.time(until) };
  const day = ticketDay(from);
  const live = waitingNow && day === "today" ? outlook : null;
  const issued = newer?.issuedTickets ?? session?.issuedTickets;
  const place = session
    ? t("ticket.placeOf", { place: appointment.position, total: issued })
    : t("ticket.place", { place: appointment.position });
  // Closing gives every waiting place back; until that has reached this ticket, nobody is sent to the desk.
  const closed = waiting && newer?.sessionStatus === "CLOSED";
  const updated = asOf ? clock.time(new Date(asOf).toISOString()) : "";

  return (
    <>
      <VisitStatement
        standing={waiting || checkedIn ? "on" : "off"}
        tag={waiting ? t("ticket.tag") : status.label}
        title={
          waiting
            ? t("ticket.from", { day: words.near(from), time: clock.time(from) })
            : cancelled
              ? t("was", { day: words.day(from), time: clock.time(from) })
              : words.at(from)
        }
        who={place}
        where={[type?.name ?? t("ticket.general"), session && t(`ticket.${session.partOfDay}`), clinic?.name].filter(Boolean).join(" · ")}
        face={appointment.position ?? ""}
      >
        {(waiting || live) && (
          // A ticket that is no longer waiting gives no arrival instruction (audit F03).
          <dl className="visit-now">
            {live && (
              <>
                <div>
                  <dt>{t("ticket.ahead")}</dt>
                  <dd>
                    {live.next ? t("ticket.next") : live.ahead === 0 ? t("ticket.nobody") : t("ticket.patients", { count: live.ahead })}
                  </dd>
                </div>
                <div>
                  <dt>{t("ticket.seen")}</dt>
                  <dd>{clock.time(live.expectedStartAt)}</dd>
                </div>
              </>
            )}
            {waiting && (
              <div>
                <dt>{t("ticket.arrive")}</dt>
                <dd>{t("ticket.window", range)}</dd>
              </div>
            )}
          </dl>
        )}
        {live && asOf && (
          <p className="care-reminder">
            <Clock size={15} />
            {t("ticket.asOf", { time: updated })}
          </p>
        )}
      </VisitStatement>

      {outlook?.invite && waiting && !closed ? (
        <InviteReply appointmentId={appointment.appointmentId} invite={outlook.invite} onGone={() => void reload()} />
      ) : null}

      <VisitKeys appointment={appointment} joined={joined} going={waiting && !closed} onCancel={waiting ? onCancel : undefined} />

      <div className="visit-cards">
        <div className="visit-stack">
          <section className="visit-card" aria-labelledby="queue-title">
            <h3 id="queue-title">{t(waiting ? "ticket.title" : "ticket.closedTitle")}</h3>
            <p className="visit-say">
              {closed
                ? tv("ticketClosed")
                : waiting
                  ? t("ticket.come", { unit: clinic?.name ?? t("ticket.outpatient"), ...range })
                  : t(cancelled ? "ticket.given" : checkedIn ? "ticket.here" : "ticket.over")}
            </p>
            {stale && live && asOf ? <Notice tone="info">{t("ticket.stale", { time: updated })}</Notice> : null}
            {waiting && outlook?.lateGraceMinutes !== undefined ? (
              <p className="visit-line-note">
                <Info size={18} />
                {tv("ticketLate", { count: outlook.lateGraceMinutes })}
              </p>
            ) : null}
            {waiting && day === "before" ? (
              <p className="visit-line-note">
                <Bell size={18} />
                {t("ticket.onTheDay")}
              </p>
            ) : null}
          </section>
          {payment}
        </div>

        <div className="visit-stack">
          <section className="visit-card" aria-labelledby="facts-title">
            <h3 id="facts-title">{t("facts.title")}</h3>
            <dl className="visit-facts">
              <div>
                <dt>{t("facts.reference")}</dt>
                <dd>{appointment.reference}</dd>
              </div>
              <div>
                <dt>{t("facts.unit")}</dt>
                <dd>{clinic?.name ?? t("facts.unlisted")}</dd>
              </div>
              <div>
                <dt>{t("facts.address")}</dt>
                <dd>
                  {clinic ? [clinic.address, whereInside(clinic)].filter(Boolean).join(", ") || t("facts.askUnit") : t("facts.askUnit")}
                </dd>
              </div>
              <div>
                <dt>{t("facts.session")}</dt>
                <dd>{session ? t("ticket.window", { from: session.startTime, to: session.endTime }) : t("ticket.loading")}</dd>
              </div>
              {waiting ? (
                <div>
                  <dt>{t("ticket.moves")}</dt>
                  <dd>{t(contact.phone ? "ticket.movesText" : "ticket.movesHere")}</dd>
                </div>
              ) : null}
            </dl>
          </section>

          <section className="visit-card" aria-labelledby="ticket-activity">
            <h3 id="ticket-activity">{t("activity.title")}</h3>
            <ol className="timeline">
              <li>
                <span className="timeline-dot dot-done">
                  <CheckMark size={11} />
                </span>
                <span>
                  <span className="timeline-title">{t("ticket.taken", { place: appointment.position })}</span>
                  <span className="timeline-sub">
                    {words.day(appointment.createdAt)}, {clock.time(appointment.createdAt)}
                  </span>
                </span>
              </li>
              {contact.email && (
                <li>
                  <span className="timeline-dot dot-blue-tint">
                    <Mail size={11} />
                  </span>
                  <span>
                    <span className="timeline-title">{t("activity.emailed")}</span>
                    <span className="timeline-sub">{t("ticket.emailedWindow")}</span>
                  </span>
                </li>
              )}
              <li>
                <span className={`timeline-dot ${cancelled ? "dot-red" : "dot-amber-tint"}`}>
                  {cancelled ? <Close size={11} /> : <Bell size={11} />}
                </span>
                <span>
                  <span className="timeline-title">{waiting ? t("ticket.watching") : status.label}</span>
                  <span className="timeline-sub">
                    {t(
                      cancelled
                        ? "ticket.back"
                        : waiting
                          ? contact.phone
                            ? "ticket.watchingText"
                            : "ticket.watchingHere"
                          : appointment.state === "NO_SHOW"
                            ? "ticket.missed"
                            : "ticket.thanks",
                    )}
                  </span>
                </span>
              </li>
            </ol>
          </section>
        </div>
      </div>
    </>
  );
}

/** A procedure asked for before requests were withdrawn (ADR 0026): closed, whether or not the unit answered. */
export function RequestDetail({ appointment }: { appointment: Appointment }) {
  const { t } = useTranslation("visits");
  const words = useVisitWords();
  const { state } = usePatientData();
  if (state.status !== "ready") return null;
  const joined = join(state.data, appointment);
  const { clinic } = joined;
  const declined = appointment.state === "DECLINED";

  return (
    <>
      <VisitStatement
        standing="off"
        tag={t(declined ? "request.declined" : "request.closed")}
        title={words.name(appointment, joined)}
        where={[clinic?.name, t("asked", { day: words.day(appointment.createdAt) })].filter(Boolean).join(" · ")}
      >
        <p className="care-reminder">
          {declined ? t("request.why", { why: appointment.declineReason ?? t("request.noWhy") }) : t("request.body")}
        </p>
        <div className="visit-answer">
          <Link className="visit-yes" to="/find-care/queue">
            {t("empty.doctor")}
          </Link>
        </div>
      </VisitStatement>
      <div className="visit-cards">
        <section className="visit-card" aria-labelledby="request-title">
          <h3 id="request-title">{t("request.title")}</h3>
          <dl className="visit-facts">
            <div>
              <dt>{t("facts.reference")}</dt>
              <dd>{appointment.reference}</dd>
            </div>
            <div>
              <dt>{t("facts.unit")}</dt>
              <dd>{clinic?.name ?? t("facts.unlisted")}</dd>
            </div>
            <div>
              <dt>{t("request.wrote")}</dt>
              <dd>{appointment.requestNote ?? t("request.nothing")}</dd>
            </div>
          </dl>
        </section>
      </div>
    </>
  );
}
