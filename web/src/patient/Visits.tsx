/**
 * "Desktop · Visits + detail" (142:2) and "Desktop · Cancel dialog" (147:2):
 * a patient's visits, one in detail, and cancelling it (FR-VIS-01, FR-VIS-02,
 * FR-VIS-03).
 *
 * Where the frame shows what Phase 1 does not have, the nearest true thing
 * stands in: the room and the fee give way to the visit's length; messaging
 * the clinic and choosing the reminder's lead time (48h, 24h, 2h) are Phase 2,
 * so the reminder is stated rather than chosen; and rescheduling is not in
 * Phase 1, so a visit is kept or cancelled.
 *
 * A visit that waits for the patient's answer (answers.ts) comes first in the
 * list under its own heading, and what it asks comes first on its page.
 *
 * The list can be searched and narrowed by specialty, clinician or clinic,
 * and it is paged rather than scrolled (feedback 2026-09-25).
 *
 * Cancelling tells the patient, before they confirm, whether it falls inside
 * the appointment type's cancellation window, which is what decides a late
 * cancellation (D-07). The reason they pick is recorded with it.
 */

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { api, ApiError } from "../api/client";
import { failureText, lost, readBack } from "../components/refusals";
import { Notice, RippleButton } from "../components/controls";
import { FailureNotice } from "../components/FailureNotice";
import { LoadingPane } from "../components/LoadingPane";
import { byPopularity, ChipRow, FilterMenu } from "../components/FilterMenu";
import { VisitHistory } from "../components/VisitHistory";
import { FeeRecord } from "../components/FeeRecord";
import { MoveVisit } from "../components/MoveVisit";
import { type Ask, askOf, choosesOwnTime } from "./answers";
import { BeforeVisit } from "./BeforeVisit";
import { NewTimeOffer } from "./NewTimeOffer";
import { PayFee } from "../components/SandboxPayment";
import { RequestDetail, TicketDetail } from "./QueueVisit";
import {
  Alert,
  Bell,
  Building,
  Calendar,
  CheckMark,
  ChevronLeft,
  Close,
  Filter,
  Info,
  Mail,
  Phone,
  Stethoscope,
  User,
} from "../components/icons";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { rank, SearchSuggest, type SuggestionGroup } from "../components/SearchSuggest";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { useTier } from "../layout/fit";
import {
  ACTIVE_STATES,
  type Appointment,
  clinicianName,
  clock,
  initials,
  join,
  past,
  reminderAt,
  stateLabel,
  ticketSubtitle,
  upcoming,
  useContact,
  usePatientData,
  directionsTo,
} from "./data";

const REASONS = ["Feeling better", "Schedule clash", "Cost", "Booked elsewhere", "Other"] as const;
const BOOKED_VIA: Record<string, string> = {
  ONLINE: "Atria web",
  WEB: "Atria web",
  APP: "Atria app",
};

/** Who booked a visit for the patient, and how: a specialist books their own follow-ups. */
function bookedVia({ channel, bookedByRole }: Pick<Appointment, "channel" | "bookedByRole">): string {
  const who = bookedByRole === "CLINICIAN" ? "Your clinician" : "Receptionist";
  if (channel === "PHONE") return `${who}, by phone`;
  if (channel === "WALK_IN") return bookedByRole === "CLINICIAN" ? `${who}, in person` : who;
  if (channel === "REFERRAL") return `${who}, from your referral`;
  return BOOKED_VIA[channel ?? ""] ?? "Atria";
}

/** What a visit that waits for an answer asks, in a line and on its button. */
const ASK: Record<Ask, { chip: string; line: (at: string) => string; action: string }> = {
  "new-time": { chip: "New time needed", line: (at) => `${at} is no longer available`, action: "Choose a new time" },
  "call-unit": { chip: "New time needed", line: (at) => `${at} is no longer available`, action: "See what to do" },
  "confirm-time": { chip: "Confirm the time", line: (at) => `The unit has set ${at} for you`, action: "Confirm the time" },
};

/** What a visit says under its name in the list. One that is off gives no time to come at. */
function visitSubtitle(
  appointment: Appointment,
  clinic: string | undefined,
  specialty: string | null | undefined,
  ask: Ask | null,
): string {
  const parts = appointment.sessionId
    ? [clinic, ticketSubtitle(appointment)]
    : ["REQUESTED", "DECLINED"].includes(appointment.state)
      ? [clinic, `asked ${clock.day(appointment.createdAt)}`]
      : ask
        ? [specialty, clinic]
        : [specialty, clinic, `${appointment.state.endsWith("CANCELLED") ? "was " : ""}${clock.time(appointment.startAt)}`];
  return parts.filter(Boolean).join(" · ");
}

function hoursUntil(instant: string, now = Date.now()): number {
  return (Date.parse(instant) - now) / 3600000;
}

export function Visits() {
  const { t } = useTranslation("visitPage");
  const { state, reload } = usePatientData();
  const contact = useContact();
  const { id } = useParams();
  const phone = useTier() === "mobile";
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  // What was just done, and to which visit: it is said on that visit only.
  const [done, setDone] = useState<{ id: string; text: string } | null>(null);
  const doneAt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A new time can be taken from further down the page than its answer shows.
    if (done) doneAt.current?.scrollIntoView?.({ block: "nearest" });
  }, [done]);

  const data = state.status === "ready" ? state.data : undefined;
  const askFor = (a: Appointment) => (data ? askOf(a, join(data, a).type) : null);
  const asking = data ? data.appointments.filter((a) => askFor(a)).sort((a, b) => a.startAt.localeCompare(b.startAt)) : [];
  const ahead = data ? upcoming(data.appointments).filter((a) => !asking.includes(a)) : [];
  // A cancelled visit that was still ahead is in here too: it is over.
  const earlier = data ? past(data.appointments).filter((a) => !asking.includes(a)) : [];
  const selectedVisit = data?.appointments.find((a) => a.appointmentId === id);
  const tab =
    params.get("show") === "past" || (selectedVisit && !ahead.includes(selectedVisit) && !asking.includes(selectedVisit))
      ? "past"
      : "upcoming";
  const inTab = tab === "past" ? earlier : [...asking, ...ahead];

  const [query, setQuery] = useState("");
  const [specialty, setSpecialty] = useState<string | null>(null);
  const [clinicianId, setClinicianId] = useState<string | null>(null);
  const [clinicId, setClinicId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);

  // What this patient's visits have in them, most visited first.
  const joined = useMemo(() => (data ? data.appointments.map((a) => ({ a, ...join(data, a) })) : []), [data]);
  const specialties = byPopularity(joined, (j) => j.clinician?.specialty);
  const clinicianOptions = byPopularity(joined, (j) => j.clinician?.clinicianProfileId).map((o) => ({
    ...o,
    label: clinicianName(joined.find((j) => j.clinician?.clinicianProfileId === o.id)?.clinician),
  }));
  const clinicOptions = byPopularity(joined, (j) => j.clinic?.clinicId).map((o) => ({
    ...o,
    label: joined.find((j) => j.clinic?.clinicId === o.id)?.clinic?.name ?? o.id,
  }));
  const shown = inTab.filter((appointment) => {
    const { clinician, clinic } = data ? join(data, appointment) : {};
    if (specialty && clinician?.specialty !== specialty) return false;
    if (clinicianId && clinician?.clinicianProfileId !== clinicianId) return false;
    if (clinicId && clinic?.clinicId !== clinicId) return false;
    if (!query.trim()) return true;
    const text = [clinicianName(clinician), clinician?.specialty, clinic?.name, appointment.reference].filter(Boolean).join(" ");
    return rank(text, query) > 0;
  });
  const menuFilters = [clinicianId, clinicId].filter(Boolean).length;
  const pages = usePages(shown, PAGE_ROWS, `${tab}|${query}|${specialty}|${clinicianId}|${clinicId}`);
  const suggestions: SuggestionGroup[] = [
    {
      id: "clinicians",
      label: "Clinicians",
      icon: User,
      items: clinicianOptions.map((o) => ({
        id: o.id,
        label: o.label,
        hint: `${o.count} ${o.count === 1 ? "visit" : "visits"}`,
        onPick: () => {
          setQuery("");
          setClinicianId(o.id);
        },
      })),
    },
    {
      id: "specialties",
      label: "Specialties",
      icon: Stethoscope,
      items: specialties.map((o) => ({
        id: o.id,
        label: o.label,
        hint: `${o.count} ${o.count === 1 ? "visit" : "visits"}`,
        onPick: () => {
          setQuery("");
          setSpecialty(o.id);
        },
      })),
    },
    {
      id: "clinics",
      label: "Units",
      icon: Building,
      items: clinicOptions.map((o) => ({
        id: o.id,
        label: o.label,
        hint: `${o.count} ${o.count === 1 ? "visit" : "visits"}`,
        onPick: () => {
          setQuery("");
          setClinicId(o.id);
        },
      })),
    },
  ];
  const selected = selectedVisit ?? shown[0];
  const cancelling = params.get("cancel") === "1" && selected && ACTIVE_STATES.includes(selected.state);
  const moving = params.get("move") === "1" && selected && ACTIVE_STATES.includes(selected.state);

  /** After an answer the page stays on that visit, wherever it now sorts in the list. */
  async function settle(id: string, text: string) {
    navigate({ pathname: `/visits/${id}`, search: params.toString() }, { replace: true });
    await reload();
    setDone({ id, text });
    navigate(`/visits/${id}`, { replace: true });
  }

  function choose(which: "upcoming" | "past") {
    setDone(null);
    navigate(which === "past" ? "/visits?show=past" : "/visits");
  }

  if (state.status === "failed") return <FailureNotice message={state.message} onRetry={() => void reload()} />;
  if (!data) {
    return (
      <div className="find-care" aria-busy="true">
        <LoadingPane glass className="find-list" />
      </div>
    );
  }

  const none = data.appointments.length === 0;
  const asked = pages.shown.filter((a) => asking.includes(a));
  const rest = pages.shown.filter((a) => !asking.includes(a));

  const row = (appointment: Appointment) => {
    const { clinician, clinic, type } = join(data, appointment);
    const status = stateLabel(appointment.state);
    const ask = askFor(appointment);
    const on = appointment === selected;
    const card = phone && tab === "upcoming";
    const to = `/visits/${appointment.appointmentId}`;
    return (
      <li key={appointment.appointmentId} className={[card && "visit-card", ask && "visit-asks"].filter(Boolean).join(" ") || undefined}>
        <Link className={`visit-item${on ? " visit-item-on" : ""}`} to={to} aria-current={on ? "true" : undefined}>
          <span className="date-tile" aria-hidden="true">
            <span>{clock.month(appointment.startAt)}</span>
            <span>{clock.date(appointment.startAt)}</span>
          </span>
          <span className="visit-text">
            <span className="visit-name">
              {appointment.sessionId
                ? `Outpatient queue, place ${appointment.position ?? ""}`
                : appointment.state === "REQUESTED" || appointment.state === "DECLINED"
                  ? (type?.name ?? "Procedure request")
                  : clinicianName(clinician)}
            </span>
            <span className="visit-sub">{visitSubtitle(appointment, clinic?.name, clinician?.specialty, ask)}</span>
            {ask && <span className="visit-ask">{ASK[ask].line(clock.time(appointment.startAt))}</span>}
            <span className={`chip chip-${ask ? "awaiting" : status.tone}`}>{ask ? ASK[ask].chip : status.label}</span>
          </span>
        </Link>
        {card && (
          <div className="visit-card-actions">
            {ACTIVE_STATES.includes(appointment.state) && Date.parse(appointment.startAt) > Date.now() && (
              <Link className="outline-danger" to={`${to}?cancel=1`}>
                Cancel visit
              </Link>
            )}
            <Link className="dock-button" to={to}>
              {ask ? ASK[ask].action : "Details"}
            </Link>
          </div>
        )}
      </li>
    );
  };

  return (
    // On a phone the list and one visit are two screens (Mobile · My visits,
    // 36:4, and Mobile · Visit details, 36:115); wider, they sit side by side.
    <div className="find-care visits" data-step={id ? "detail" : "list"}>
      <section className="find-list glass" aria-labelledby="visits-title">
        <header className="find-head">
          <h1 id="visits-title">Your visits</h1>
          <p>
            {asking.length > 0 && `${asking.length} ${asking.length === 1 ? "needs" : "need"} your answer · `}
            {ahead.length} upcoming · {earlier.filter((a) => ["COMPLETED", "AWAITING_FEEDBACK"].includes(a.state)).length} completed
          </p>
        </header>
        <div className="visits-tabs" role="tablist" aria-label="Visits">
          <span
            className="visits-pill"
            aria-hidden="true"
            style={{ transform: tab === "past" ? "translateX(calc(100% + 5px))" : "none" }}
          />
          <button type="button" role="tab" aria-selected={tab === "upcoming"} onClick={() => choose("upcoming")}>
            Upcoming
          </button>
          <button type="button" role="tab" aria-selected={tab === "past"} onClick={() => choose("past")}>
            Past visits
          </button>
        </div>
        {!none && (
          <SearchSuggest
            label="Search your visits"
            placeholder="Clinician, specialty or reference"
            value={query}
            onChange={setQuery}
            groups={suggestions}
            trailing={
              <button
                ref={filterButton}
                type="button"
                className={`filter-button${menuOpen || menuFilters ? " filter-on" : ""}`}
                aria-label="Filters"
                aria-haspopup="dialog"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(true)}
              >
                <Filter size={17} />
              </button>
            }
          />
        )}
        {specialties.length > 1 && (
          <ChipRow
            label="Specialty"
            options={specialties}
            value={specialty}
            onChange={setSpecialty}
            onMore={() => setMenuOpen(true)}
            moreActive={menuFilters}
          />
        )}
        <FilterMenu
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          anchor={filterButton}
          title="Filter your visits"
          sections={[
            { id: "specialty", label: "Specialty", options: specialties, value: specialty, onChange: setSpecialty },
            {
              id: "clinician",
              label: "Clinician",
              options: clinicianOptions,
              value: clinicianId,
              onChange: setClinicianId,
              allLabel: "Any clinician",
            },
            { id: "clinic", label: "Unit", options: clinicOptions, value: clinicId, onChange: setClinicId, allLabel: "Any unit" },
          ]}
          results={shown.length === 1 ? "Show 1 visit" : `Show ${shown.length} visits`}
          onClear={() => {
            setSpecialty(null);
            setClinicianId(null);
            setClinicId(null);
          }}
        />
        {/* What needs the patient comes first, whatever its date. */}
        <div className="visit-groups">
          {asked.length > 0 && (
            <>
              <h2 className="visit-group" id="visits-asking">
                Needs your answer
              </h2>
              <ul className="clinicians visit-list" aria-labelledby="visits-asking">
                {asked.map(row)}
              </ul>
            </>
          )}
          {asked.length > 0 && rest.length > 0 && <h2 className="visit-group">Coming up</h2>}
          {rest.length > 0 && (
            <ul className="clinicians visit-list" aria-label={tab === "past" ? "Past visits" : "Upcoming visits"}>
              {rest.map(row)}
            </ul>
          )}
          {!shown.length && inTab.length > 0 && <p className="empty">No visits match. Try another name, or clear the filters.</p>}
          {!inTab.length && tab === "past" && <p className="empty">Past visits will be listed here.</p>}
          {!inTab.length && tab === "upcoming" && (
            <div className="visits-none">
              <span className="visits-none-icon" aria-hidden="true">
                <Calendar size={24} />
              </span>
              <h2>{none ? "No visits yet" : "Nothing booked"}</h2>
              <p>Once you book, your visit shows here with when to come and where to go.</p>
              <Link className="dock-button" to="/find-care/queue">
                See a doctor
              </Link>
              <Link className="outline-button" to="/find-care">
                Find care
              </Link>
            </div>
          )}
        </div>
        {shown.length > 0 && (
          <Pager
            first={pages.first}
            last={pages.last}
            total={pages.total}
            page={pages.page}
            pages={pages.pages}
            onPrevious={pages.previous}
            onNext={pages.next}
          />
        )}
      </section>

      <section className="find-detail glass visit-detail" aria-label="Visit details">
        <div className="phone-bar">
          <Link className="square-button" to={`/visits${tab === "past" ? "?show=past" : ""}`} aria-label="Back to your visits">
            <ChevronLeft size={18} />
          </Link>
          <span>Visit details</span>
        </div>
        {done && done.id === selected?.appointmentId && (
          <div ref={doneAt}>
            <Notice tone="success">{done.text}</Notice>
          </div>
        )}
        {selected ? (
          <VisitDetail
            key={selected.appointmentId}
            appointment={selected}
            onCancel={() => setParams({ cancel: "1" })}
            onMove={() => setParams({ move: "1" })}
            onMoved={(moved) =>
              settle(
                selected.appointmentId,
                `Booked for ${clock.day(moved.startAt)} at ${clock.time(moved.startAt)}. Your reference stays ${moved.reference}.`,
              )
            }
            onConfirmed={() => settle(selected.appointmentId, "Thank you. The unit knows you are coming.")}
          />
        ) : (
          <p className="empty">
            {inTab.length
              ? "Choose a visit to see its details."
              : "The details of a visit show here: when to come, where to go and who you will see."}
          </p>
        )}
      </section>

      {moving && selected && (
        <MoveVisit
          appointment={selected}
          type={join(data, selected).type}
          who={{
            givenName: join(data, selected).clinician?.givenName,
            familyName: join(data, selected).clinician?.familyName,
            label: clinicianName(join(data, selected).clinician),
          }}
          withWhom={join(data, selected).clinic?.name ?? ""}
          byStaff={false}
          onClose={() => setParams({})}
          onMoved={(moved) =>
            settle(
              selected.appointmentId,
              `Moved to ${clock.day(moved.startAt)} at ${clock.time(moved.startAt)}. Your reference stays ${moved.reference}${contact.email ? ", and we have emailed you" : ""}. ${t("move.calendar")}`,
            )
          }
        />
      )}
      {cancelling && selected && (
        <CancelDialog
          appointment={selected}
          onClose={() => setParams({})}
          onCancelled={(message) => settle(selected.appointmentId, message)}
        />
      )}
    </div>
  );
}

function VisitDetail({
  appointment,
  onCancel,
  onMove,
  onMoved,
  onConfirmed,
}: {
  appointment: Appointment;
  onCancel: () => void;
  onMove: () => void;
  onMoved: (moved: Appointment) => Promise<void>;
  onConfirmed: () => Promise<void>;
}) {
  const { t } = useTranslation("visitPage");
  const { state, reload } = usePatientData();
  const contact = useContact();
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  if (state.status !== "ready") return null;
  const { clinician, clinic, type } = join(state.data, appointment);
  const status = stateLabel(appointment.state);
  const ask = askOf(appointment, type);
  // Staff size a procedure when they place it, so its own length comes before the type's.
  const held = (Date.parse(appointment.endAt) - Date.parse(appointment.startAt)) / 60000;
  const minutes = held > 0 ? held : (type?.durationUnits ?? 0) * state.data.gridUnitMinutes;
  const active = ACTIVE_STATES.includes(appointment.state) && Date.parse(appointment.startAt) > Date.now();
  // Cancelled or without a time: nothing on the page may read as a time to come at.
  const cancelled = appointment.state.endsWith("CANCELLED");
  const off = cancelled || appointment.state === "DISRUPTED";
  const lead = state.data.reminderLeadHours;
  const reminder = reminderAt(appointment, lead);
  // A visit the hospital disrupted can be called off for as long as it stays open.
  const canCancel = active || appointment.state === "DISRUPTED";
  const going = !off && [...ACTIVE_STATES, "ARRIVED", "IN_CONSULTATION"].includes(appointment.state);
  const directions = clinic ? directionsTo(clinic) : "https://www.google.com/maps";
  // Tablet (52:2) and phone (36:115) hold the actions outside the cards.
  const tablet = useTier() !== "desktop";
  async function confirm() {
    setConfirming(true);
    setFailed(null);
    try {
      await api(`/appointments/${appointment.appointmentId}/confirm`, { method: "POST" });
      await onConfirmed();
    } catch (caught) {
      setFailed(failureText(t, caught, t("failed"), "patient"));
      setConfirming(false);
      // Refused, not lost on the way: the visit is no longer what is shown.
      if (caught instanceof ApiError && caught.status === 409) void reload();
    }
  }

  const confirmButton = (label: string, className: string) => (
    <RippleButton className={className} disabled={confirming} aria-busy={confirming || undefined} onClick={confirm}>
      {confirming ? <LoadingIndicator size={20} label="Confirming" /> : <CheckMark size={15} />}
      {confirming ? "Confirming" : label}
    </RippleButton>
  );

  // What the visit asks, first on its page (answers.ts).
  const answer =
    ask === "new-time" ? (
      <NewTimeOffer appointment={appointment} onMoved={onMoved} onMore={onMove} />
    ) : ask === "call-unit" ? (
      <section className="panel inner-card new-time" aria-labelledby="new-time-title">
        <h3 id="new-time-title">The unit sets your new time</h3>
        <p className="new-time-head">
          <Alert size={16} />
          Your clinician can no longer see you at {clock.time(appointment.startAt)}. Please don't come in at the old time.
        </p>
        <p className="new-time-note">
          A procedure is given its time by {clinic?.name ?? "the unit"}, so it cannot be chosen here. Call them to agree on another.
        </p>
        {clinic?.phone && (
          <a className="dock-button" href={`tel:${clinic.phone.replace(/\s/g, "")}`}>
            <Phone size={16} />
            Call {clinic.phone}
          </a>
        )}
      </section>
    ) : ask === "confirm-time" ? (
      <section className="panel inner-card new-time" aria-labelledby="new-time-title">
        <h3 id="new-time-title">Confirm the time</h3>
        <p className="new-time-note">
          {clinic?.name ?? "The unit"} has set your procedure for {clock.day(appointment.startAt)} at {clock.time(appointment.startAt)}.
          Tell them you will be there. If you cannot come, cancel below or call the unit
          {clinic?.phone && (
            <>
              {" "}
              on <span className="new-time-phone">{clinic.phone}</span>
            </>
          )}
          .
        </p>
        {failed && <Notice tone="error">{failed}</Notice>}
        {confirmButton("Confirm the time", "dock-button")}
      </section>
    ) : null;

  const actions = (
    <div className={`visit-actions${ask ? " visit-actions-quiet" : ""}`}>
      {failed && !ask && <Notice tone="error">{failed}</Notice>}
      {active && !ask && appointment.state === "BOOKED" && confirmButton("I'll be there", "tonal-button")}
      {active && !ask && choosesOwnTime(type) && (
        <RippleButton className="outline-button" onClick={onMove}>
          Move visit
        </RippleButton>
      )}
      {canCancel && (
        <RippleButton className="outline-danger" onClick={onCancel}>
          Cancel visit
        </RippleButton>
      )}
      {/* Only while the visit is going ahead: a cancelled, past or
          rebook-needed visit has nowhere to go yet. */}
      {active && !off && (
        <a className="dock-button directions" href={directions} target="_blank" rel="noreferrer">
          Get directions
        </a>
      )}
    </div>
  );

  // A queue ticket and an old procedure request read differently (QueueVisit.tsx).
  if (appointment.sessionId) {
    const waiting = ["BOOKED", "CONFIRMED"].includes(appointment.state);
    return (
      <TicketDetail
        appointment={appointment}
        payment={<PayFee appointmentId={appointment.appointmentId} service={type?.name} asks={going} />}
        actions={
          <div className="visit-actions">
            {waiting && (
              <RippleButton className="outline-danger" onClick={onCancel}>
                Give up my place
              </RippleButton>
            )}
            {waiting && (
              <a className="dock-button directions" href={directions} target="_blank" rel="noreferrer">
                Get directions
              </a>
            )}
          </div>
        }
      />
    );
  }
  if (appointment.state === "REQUESTED" || appointment.state === "DECLINED") {
    return (
      <RequestDetail
        appointment={appointment}
        actions={
          <div className="visit-actions">
            <Link className="dock-button" to="/find-care/queue">
              See a doctor
            </Link>
          </div>
        }
      />
    );
  }

  return (
    <>
      <div className={`visit-hero${ask ? " visit-hero-awaiting" : active ? "" : ` visit-hero-${status.tone}`}`}>
        <span className="hero-bloom" aria-hidden="true" />
        <span className="hero-tag">{(ask ? ASK[ask].chip : status.label).toUpperCase()}</span>
        <h2>{clock.long(appointment.startAt)}</h2>
        <p>{[type?.name, `${minutes} minutes`, clinic?.name].filter(Boolean).join(" · ")}</p>
        <dl className={`visit-cells${off ? " visit-cells-pair" : ""}`}>
          <div>
            <dt>{off ? "WAS AT" : "STARTS"}</dt>
            <dd>{clock.time(appointment.startAt)}</dd>
          </div>
          {!off && (
            <>
              <div>
                <dt>ENDS</dt>
                <dd>{clock.time(appointment.endAt)}</dd>
              </div>
              <div>
                <dt>DURATION</dt>
                <dd>{minutes} min</dd>
              </div>
            </>
          )}
          <div>
            <dt>REF</dt>
            <dd>{appointment.reference}</dd>
          </div>
        </dl>
      </div>

      {answer}

      {/* Keyed on the state and time: a cancel or a move re-reads whether the
          answers can still be changed. */}
      {type?.intakeFormId && (
        <BeforeVisit
          key={`${appointment.appointmentId}-${appointment.state}-${appointment.startAt}`}
          appointmentId={appointment.appointmentId}
          clinician={clinicianName(clinician)}
        />
      )}

      <div className="visit-cols">
        <div className="visit-col">
          <section className="panel inner-card" aria-labelledby="who-title">
            <h3 id="who-title">Clinician and unit</h3>
            {cancelled && (
              <p className="queue-note">
                <Info size={16} />
                This visit is cancelled. You do not need to come for it.
              </p>
            )}
            <div className="who">
              <span className="clinician-avatar" style={{ background: "var(--gradient-primary)" }} aria-hidden="true">
                {initials(clinician?.givenName, clinician?.familyName)}
              </span>
              <span>
                <span className="clinician-name">{clinicianName(clinician)}</span>
                <span className="who-sub">{clinician?.specialty}</span>
              </span>
            </div>
            <dl className="facts-list">
              <div>
                <dt>Unit</dt>
                <dd>{clinic?.name ?? "Not listed"}</dd>
              </div>
              <div>
                <dt>Address</dt>
                <dd>{clinic?.address ?? "Ask the clinic"}</dd>
              </div>
              <div>
                <dt>Booked</dt>
                <dd>{clock.day(appointment.createdAt)}</dd>
              </div>
              <div>
                <dt>Booked via</dt>
                <dd>{bookedVia(appointment)}</dd>
              </div>
              <FeeRecord appointmentId={appointment.appointmentId} state={appointment.state} />
              {active && (
                <div>
                  <dt>Reminder</dt>
                  <dd>
                    {appointment.state === "DISRUPTED"
                      ? "Set again once you choose"
                      : reminder && reminder.getTime() > Date.now()
                        ? `${contact.email ? "SMS and email" : "SMS"}, ${lead} ${lead === 1 ? "hour" : "hours"} before`
                        : reminder
                          ? `Was due ${clock.day(reminder)}, ${clock.time(reminder)}`
                          : "SMS sent at booking"}
                  </dd>
                </div>
              )}
            </dl>
          </section>
          <PayFee appointmentId={appointment.appointmentId} service={type?.name} asks={going} />
        </div>

        <section className="panel inner-card" aria-labelledby="activity-title">
          <h3 id="activity-title">Activity</h3>
          <VisitHistory
            appointmentId={appointment.appointmentId}
            audience="patient"
            refresh={`${appointment.state}-${appointment.startAt}`}
            fallback={
              <>
                <li>
                  <span className="timeline-dot dot-done">
                    <CheckMark size={11} />
                  </span>
                  <span>
                    <span className="timeline-title">Booked in Atria</span>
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
                      <span className="timeline-sub">
                        {clock.day(appointment.createdAt)}, {clock.time(appointment.createdAt)}
                      </span>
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
                      <span className="timeline-sub">The time went back on the calendar and the reminder was removed</span>
                    </span>
                  </li>
                ) : appointment.state === "DISRUPTED" ? (
                  <li>
                    <span className="timeline-dot dot-amber-tint">
                      <Alert size={11} />
                    </span>
                    <span>
                      <span className="timeline-title">New time needed</span>
                      <span className="timeline-sub">The clinician is no longer available; the reminder was removed</span>
                    </span>
                  </li>
                ) : null}
              </>
            }
          >
            {!appointment.state.endsWith("CANCELLED") && appointment.state !== "DISRUPTED" && (
              <li>
                <span className="timeline-dot dot-amber-tint">
                  <Bell size={11} />
                </span>
                <span>
                  <span className="timeline-title">
                    {reminder ? (reminder.getTime() > Date.now() ? "SMS reminder scheduled" : "SMS reminder") : "SMS confirmation sent"}
                  </span>
                  <span className="timeline-sub">
                    {reminder
                      ? `${clock.day(reminder)}, ${clock.time(reminder)} · ${lead}h before`
                      : `The visit was less than ${lead} hours away when booked`}
                  </span>
                </span>
              </li>
            )}
          </VisitHistory>
          {!tablet && actions}
        </section>
      </div>
      {/* The tablet frame (52:2) runs the actions under both cards. */}
      {tablet && actions}
    </>
  );
}

interface CancellationPreview {
  outcome: string;
  entitlement: "FULL" | "PARTIAL" | "NONE";
  amountMinor: number | null;
  currency: string | null;
  freeUntil: string;
}

/** The entitlement bands (FR-MSR-06), in the patient's words. A record, never money moved (FR-MSR-07). */
export const ENTITLEMENT: Record<"FULL" | "PARTIAL" | "NONE", { label: string; tone: string; note: string }> = {
  FULL: { label: "Full refund", tone: "confirmed", note: "The whole visit fee is recorded as not owed." },
  PARTIAL: { label: "Partial refund", tone: "awaiting", note: "Cancelling this late, part of the visit fee is recorded as owed." },
  NONE: { label: "No refund", tone: "neutral", note: "The visit fee is recorded as owed." },
};

export const fee = (amount: number, currency: string | null) => `${new Intl.NumberFormat("en-GB").format(amount)} ${currency ?? "XAF"}`;

function CancelDialog({
  appointment,
  onClose,
  onCancelled,
}: {
  appointment: Appointment;
  onClose: () => void;
  onCancelled: (message: string) => Promise<void>;
}) {
  const { t } = useTranslation("visitPage");
  const { state } = usePatientData();
  const contact = useContact();
  const [reason, setReason] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  // What cancelling now would record, from the server (FR-MSR-06), shown before the confirm.
  const [preview, setPreview] = useState<CancellationPreview | null>(null);
  useEffect(() => {
    let live = true;
    api<{ cancellationPreview?: CancellationPreview | null }>(`/appointments/${appointment.appointmentId}`)
      .then((found) => live && setPreview(found.cancellationPreview ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [appointment.appointmentId]);

  // Escape closes it, and focus starts inside it.
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  if (state.status !== "ready") return null;
  const { clinician, clinic, type } = join(state.data, appointment);
  const ticket = Boolean(appointment.sessionId);
  const windowHours = (type?.cancellationWindowMinutes ?? 1440) / 60;
  const away = hoursUntil(appointment.startAt);
  // A time the hospital took away is never the patient's late cancellation (core/booking.cancellation).
  const disrupted = appointment.state === "DISRUPTED";
  const late = !disrupted && away < windowHours;
  const flagged = !disrupted && (preview ? preview.entitlement !== "FULL" : late);
  const minutes = Math.round((Date.parse(appointment.endAt) - Date.parse(appointment.startAt)) / 60000);
  const awayText = away >= 48 ? `${Math.round(away / 24)} days` : `${Math.max(1, Math.round(away))} hours`;

  const cancelled = (outcome: string) =>
    onCancelled(
      ticket
        ? t(outcome === "CANCELLED_LATE" ? "giveUp.saidLate" : "giveUp.said", { reference: appointment.reference })
        : outcome === "CANCELLED_LATE"
          ? `Visit ${appointment.reference} cancelled. It was inside ${windowHours} hours, so it is recorded as late.`
          : `Visit ${appointment.reference} cancelled. The time is free for someone else, and your reminder is removed.`,
    );

  async function cancel(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    try {
      const result = await api<{ outcome: string }>(`/appointments/${appointment.appointmentId}`, {
        method: "DELETE",
        json: reason ? { reason: reason === "Other" && other.trim() ? `Other: ${other.trim()}` : reason } : {},
      });
      await cancelled(result.outcome);
    } catch (caught) {
      if (lost(caught) && (await readBack(appointment.appointmentId))?.state.endsWith("CANCELLED")) {
        await cancelled(late ? "CANCELLED_LATE" : "CANCELLED_IN_WINDOW");
        return;
      }
      setFailure(failureText(t, caught, t("cancel.failed"), "patient"));
      setBusy(false);
    }
  }

  return createPortal(
    <div className="scrim" onClick={() => !busy && onClose()}>
      <div
        ref={dialog}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-title"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="dialog-icon" aria-hidden="true">
          <Calendar size={22} />
        </span>
        <h2 id="cancel-title">{ticket ? t("giveUp.title") : "Cancel this visit?"}</h2>
        <p className="dialog-lede">
          {disrupted
            ? "The hospital could not keep this time. Cancelling closes the visit instead of choosing a new time"
            : ticket
              ? t("giveUp.lede")
              : "The time goes back on the calendar straight away and your reminder is removed"}
          {contact.email ? ". A cancellation notice is emailed to you." : "."}
        </p>
        <div className="dialog-visit">
          <span className="clinician-avatar" style={{ background: "var(--gradient-primary)" }} aria-hidden="true">
            {clinician ? initials(clinician.givenName, clinician.familyName) : <Stethoscope size={20} />}
          </span>
          <span className="dialog-visit-text">
            <span className="clinician-name">
              {clinician ? clinicianName(clinician) : appointment.sessionId ? "General consultation" : (type?.name ?? "Your visit")}
            </span>
            <span className="who-sub">
              {[clinician?.specialty, clinic?.name, !appointment.sessionId && minutes > 0 ? `${minutes} minutes` : null]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span className="dialog-when">
            <span>{clock.time(appointment.startAt)}</span>
            <span>{clock.day(appointment.startAt)}</span>
          </span>
        </div>
        <form onSubmit={cancel}>
          <p className="dialog-label" id="reason-label">
            REASON (OPTIONAL)
          </p>
          <div className="chips" role="radiogroup" aria-labelledby="reason-label">
            {REASONS.map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={reason === option}
                className={`chip-choice${reason === option ? " chip-on" : ""}`}
                onClick={() => setReason((current) => (current === option ? null : option))}
              >
                {option}
              </button>
            ))}
          </div>
          {reason === "Other" && (
            <textarea
              className="dialog-text"
              aria-label="Your reason"
              placeholder="Tell the unit why, in a few words"
              maxLength={300}
              autoFocus
              value={other}
              onChange={(event) => setOther(event.target.value)}
            />
          )}
          <div className={`dialog-note${flagged ? " dialog-note-late" : " dialog-note-calm"}`}>
            {flagged ? <Alert size={15} /> : <Info size={15} />}
            <p>
              {disrupted
                ? "The hospital took this time away, so nothing is recorded against you, whenever you cancel."
                : late
                  ? `This visit is ${awayText} away, inside the ${windowHours} hour cancellation window, so it will be recorded as a late cancellation.`
                  : `Cancelling inside ${windowHours} hours of a visit is recorded by the hospital. This one is ${awayText} away, so nothing is flagged.`}
            </p>
          </div>
          <dl className="fee-band" aria-label="What cancelling now records">
            <div>
              <dt>Refund</dt>
              <dd>
                <span className={`chip chip-${ENTITLEMENT[preview?.entitlement ?? (late ? "PARTIAL" : "FULL")].tone}`}>
                  {ENTITLEMENT[preview?.entitlement ?? (late ? "PARTIAL" : "FULL")].label}
                </span>
              </dd>
            </div>
            {preview?.amountMinor != null && (
              <div>
                <dt>Visit fee</dt>
                <dd>{fee(preview.amountMinor, preview.currency)}</dd>
              </div>
            )}
          </dl>
          <p className="fee-band-note">
            {ENTITLEMENT[preview?.entitlement ?? (late ? "PARTIAL" : "FULL")].note} This is a record only: cancelling here moves no money.
          </p>
          {failure && <Notice tone="error">{failure}</Notice>}
          <div className="dialog-actions">
            <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
              {ticket ? t("giveUp.keep") : "Keep appointment"}
            </button>
            <button type="submit" className="danger-button" disabled={busy} aria-busy={busy || undefined}>
              {busy ? <LoadingIndicator size={20} label="Cancelling" /> : null}
              {busy ? (ticket ? t("giveUp.doing") : "Cancelling") : ticket ? t("giveUp.do") : "Cancel visit"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
