/**
 * Home: the next visit, the ways to get care, and what else is coming up
 * (FR-VIS-01).
 *
 * Redesigned 2026-12-23 with the landing page as its reference: one large
 * statement, white tiles on a pale ground, blue as the only accent, and no
 * greeting. Each thing is said once. What Home used to repeat lives where it
 * belongs: the reference, cancelling and the unit's hours on the visit, past
 * visits and what happened to them in My visits, reminders in Account.
 *
 * Two things keep their place at the top (assessment 2026-12-22): a visit
 * whose time no longer works, and the queue to see a doctor today.
 */

import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import { Notice, useRipples } from "../components/controls";
import { Bell, Calendar, ChevronRight, Pin, Plus, Pulse, Repeat, Search, Stethoscope } from "../components/icons";
import { EmptyState } from "../components/EmptyState";
import { LoadingPane } from "../components/LoadingPane";
import { SearchSuggest } from "../components/SearchSuggest";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { useTier } from "../layout/fit";
import { AddToCalendar } from "./AddToCalendar";
import { AvailableToday } from "./AvailableToday";
import { careChoices, careSuggestions } from "./careSearch";
import {
  type Appointment,
  clinicianName,
  clock,
  directionsTo,
  initials,
  join,
  type Loaded,
  past,
  reminderAt,
  stateLabel,
  ticketWaits,
  upcoming,
  usePatientData,
} from "./data";
import { askOf } from "./answers";
import { dayLong, dayNear, dayShort, monthTile } from "./homeText";
import { NewTimeNeeded, needingNewTime } from "./NewTimeNeeded";
import { SeeDoctor } from "./SeeDoctor";

/** Visits listed before the rest are left to My visits. */
const ROWS = 4;
/** A visit in one of these states is going ahead, so its row needs no label. */
const AS_PLANNED = ["BOOKED", "CONFIRMED"];

/** "Dr Name", or the neutral phrase when the directory has no such clinician. */
function useDoctor() {
  const { t } = useTranslation("home");
  return (clinician: Parameters<typeof clinicianName>[0]) => (clinician ? clinicianName(clinician) : t("hero.yourClinician"));
}

/** The state's words in the active language, with its tone from the shared table. */
function useStatus() {
  const { t } = useTranslation("home");
  return (visit: Appointment, data: Loaded) => {
    const { label, tone } = stateLabel(visit.state);
    // A time the unit set is not confirmed until the patient says so (answers.ts).
    if (askOf(visit, join(data, visit).type) === "confirm-time")
      return { label: t("state.confirmTime"), tone: "awaiting" as const, asks: true };
    return { label: t(`state.${visit.state}`, { defaultValue: label }), tone, asks: false };
  };
}

export function PatientHome() {
  const { t } = useTranslation("home");
  const { state, reload } = usePatientData();
  const phone = useTier() === "mobile";

  if (state.status === "failed") {
    return (
      <div className="page">
        <Notice tone="error">
          {state.message}{" "}
          <button type="button" className="link" onClick={() => void reload()}>
            {t("tryAgain")}
          </button>
        </Notice>
      </div>
    );
  }

  const data = state.status === "ready" ? state.data : undefined;
  return (
    <div className="care-home">
      <h1 className="visually-hidden">{t("title")}</h1>
      {phone ? <PhoneBar /> : <SearchBar data={data} />}
      {data ? <Content data={data} phone={phone} /> : <LoadingPane label={t("summary.loading")} />}
    </div>
  );
}

/** The phone's bar: whose app this is, and search a tap away. */
function PhoneBar() {
  const { t } = useTranslation("home");
  return (
    <header className="care-bar">
      <span className="care-logo" aria-hidden="true">
        <Pulse size={20} />
      </span>
      <span className="care-wordmark">ATRIA</span>
      <Link className="icon-button" to="/find-care" aria-label={t("search")}>
        <Search size={21} />
      </Link>
      <LanguageSwitcher />
    </header>
  );
}

function SearchBar({ data }: { data?: Loaded }) {
  const { t } = useTranslation("home");
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  // Guesses from everything Find care can narrow by, and goes there already narrowed.
  const suggestions = useMemo(() => {
    const clinicians = data?.bookable ?? [];
    const clinics = data?.clinics ?? [];
    const go = (name: string, value: string) => navigate(`/find-care?${name}=${encodeURIComponent(value)}`);
    return careSuggestions(clinicians, clinics, careChoices(clinicians, clinics), {
      clinician: (id) => go("clinician", id),
      specialty: (name) => go("specialty", name),
      clinic: (id) => go("clinic", id),
      language: (code) => go("language", code),
    });
  }, [data, navigate]);

  return (
    <header className="care-bar">
      <SearchSuggest
        form
        className="top-search"
        label={t("search")}
        placeholder={t("search")}
        value={query}
        onChange={setQuery}
        onSubmit={(words) => navigate(words.trim() ? `/find-care?q=${encodeURIComponent(words.trim())}` : "/find-care")}
        groups={suggestions}
      />
    </header>
  );
}

function Content({ data, phone }: { data: Loaded; phone: boolean }) {
  const { t } = useTranslation("home");
  const doctor = useDoctor();
  const ahead = upcoming(data.appointments);
  const needTime = needingNewTime(data.appointments);
  // The statement is the next visit, but not one whose time no longer works,
  // which is asked about above.
  const next = ahead.find((a) => a.state !== "DISRUPTED");
  // A visit the hospital called off stays in view until its day has gone.
  const calledOff = data.appointments.filter((a) => a.state === "CLINIC_CANCELLED" && new Date(a.startAt) > new Date());
  const others = [...ahead.filter((a) => a !== next && a.state !== "DISRUPTED"), ...calledOff].sort((a, b) =>
    a.startAt.localeCompare(b.startAt),
  );
  // Book again suggests the clinician last seen, or else the one booked next;
  // never one whose visit was cancelled, nor one who takes no bookings: a
  // doctor of the day's queue is seen through See a doctor, above.
  const booked = (a: Appointment) => data.bookable.find((c) => c.clinicianProfileId === a.clinicianProfileId);
  const again = [...past(data.appointments), ...(next ? [next] : [])]
    .filter((a) => !a.state.endsWith("CANCELLED"))
    .map(booked)
    .find(Boolean);

  return (
    <>
      <NewTimeNeeded visits={needTime} />
      {next ? <NextVisit visit={next} data={data} /> : !needTime.length && <NoVisit />}

      <nav className="care-services" aria-label={t("services.label")}>
        <SeeDoctor />
        <Service to="/find-care" icon={<Plus size={22} />} title={t("book")} detail={t("services.bookSub")} />
        {again && (
          <Service
            to={`/find-care?clinician=${again.clinicianProfileId}`}
            icon={<Repeat size={21} />}
            title={t("services.again")}
            detail={doctor(again)}
          />
        )}
      </nav>

      {others.length > 0 ? (
        <section className="care-coming" aria-labelledby="coming-title">
          <div className="care-head">
            <h2 id="coming-title">{t("upcoming.title")}</h2>
            <Link className="link" to="/visits">
              {t("seeAll")}
            </Link>
          </div>
          <ul>
            {others.slice(0, ROWS).map((visit) => (
              <VisitRow key={visit.appointmentId} visit={visit} data={data} />
            ))}
          </ul>
        </section>
      ) : (
        !next && !needTime.length && <NothingComing />
      )}

      {/* With nothing booked, who can see you today is the next step on every screen. */}
      {(phone || !ahead.length) && <AvailableToday />}
    </>
  );
}

/** The next visit as one statement: when, with whom, and the ways to act on it. */
function NextVisit({ visit, data }: { visit: Appointment; data: Loaded }) {
  const { t, i18n } = useTranslation("home");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const status = useStatus();
  const doctor = useDoctor();
  const joined = join(data, visit);
  const { clinician, clinic } = joined;
  const standing = status(visit, data);
  const reminder = ["ARRIVED", "IN_CONSULTATION"].includes(visit.state) ? undefined : reminderAt(visit, data.reminderLeadHours);

  return (
    <section className="care-next" aria-label={t("hero.label")}>
      <p className="care-eyebrow">{t("hero.tag", { status: standing.label.toUpperCase() })}</p>
      <h2>{t("hero.when", { day: dayNear(t, visit.startAt, lng), time: clock.time(visit.startAt) })}</h2>
      {/* A queue place reads as the other lists put it: the queue and the place. */}
      <p className="care-who">{visit.sessionId ? t("hero.queue", { place: visit.position ?? "" }) : doctor(clinician)}</p>
      <p className="care-where">{[clinician?.specialty, clinic?.name].filter(Boolean).join(" · ")}</p>
      {reminder && reminder > new Date() && (
        <p className="care-reminder">
          <Bell size={15} />
          {t("hero.reminder", { day: dayShort(reminder, lng), time: clock.time(reminder) })}
        </p>
      )}
      <div className="care-actions">
        <Link className="care-action care-action-main" to={`/visits/${visit.appointmentId}`}>
          {t(standing.asks ? "hero.confirm" : "hero.details")}
        </Link>
        {clinic?.address && (
          <a className="care-action" href={directionsTo(clinic)} target="_blank" rel="noreferrer">
            <Pin size={18} />
            <span>{t("hero.directions")}</span>
          </a>
        )}
        <AddToCalendar appointment={visit} joined={joined} className="care-action">
          <Calendar size={18} />
          <span>{t("hero.calendar")}</span>
        </AddToCalendar>
      </div>
      <span className="care-ring" aria-hidden="true" />
      <span className="care-face" aria-hidden="true">
        {visit.sessionId ? (visit.position ?? "") : initials(clinician?.givenName, clinician?.familyName) || "DR"}
      </span>
    </section>
  );
}

/** Nothing booked: what Atria does, and where to start. */
function NoVisit() {
  const { t } = useTranslation("home");
  return (
    <section className="care-next care-none" aria-label={t("hero.label")}>
      <p className="care-eyebrow">{t("hero.emptyTag")}</p>
      <h2>{t("hero.emptyTitle")}</h2>
      <p className="care-where">{t("hero.emptyBody")}</p>
      <div className="care-actions">
        <Link className="care-action care-action-main" to="/find-care">
          {t("hero.findCare")}
        </Link>
      </div>
      <span className="care-ring" aria-hidden="true" />
      <span className="care-face" aria-hidden="true">
        <Calendar size={64} />
      </span>
    </section>
  );
}

/** What this list will hold, for someone who has not booked yet. */
function NothingComing() {
  const { t } = useTranslation("home");
  return (
    <section className="care-coming" aria-labelledby="coming-title">
      <div className="care-head">
        <h2 id="coming-title">{t("upcoming.title")}</h2>
      </div>
      <EmptyState
        icon={Calendar}
        title={t("upcoming.empty")}
        points={[
          { icon: Stethoscope, text: t("upcoming.emptyWho") },
          { icon: Bell, text: t("upcoming.emptyReminder") },
          { icon: Repeat, text: t("upcoming.emptyChange") },
        ]}
      />
    </section>
  );
}

/** One way to get care, in the shape of "See a doctor today" beside it. */
function Service({ to, icon, title, detail }: { to: string; icon: ReactNode; title: string; detail: string }) {
  const { start, layer } = useRipples();
  return (
    <Link className="care-now glass-tile" to={to} onPointerDown={start}>
      {layer}
      <span className="care-now-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="care-now-text">
        <span className="care-now-title">{title}</span>
        <span className="care-now-sub">{detail}</span>
      </span>
      <span className="care-now-go" aria-hidden="true">
        <ChevronRight size={18} />
      </span>
    </Link>
  );
}

/** A visit in the list: the whole row opens it, and a label shows only when something is not as planned. */
function VisitRow({ visit, data }: { visit: Appointment; data: Loaded }) {
  const { t, i18n } = useTranslation("home");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const status = useStatus();
  const doctor = useDoctor();
  const { start, layer } = useRipples();
  const { clinician, clinic } = join(data, visit);
  const label = status(visit, data);
  // A queue place has an arrival, as My visits words it.
  const when =
    visit.sessionId && ticketWaits(visit.state) ? t("row.arrive", { time: clock.time(visit.startAt) }) : clock.time(visit.startAt);
  return (
    <li>
      <Link className="care-row" to={`/visits/${visit.appointmentId}`} onPointerDown={start}>
        {layer}
        <span className="care-date" aria-hidden="true">
          <span>{monthTile(visit.startAt, lng)}</span>
          <span>{clock.date(visit.startAt)}</span>
        </span>
        <span className="care-row-text">
          <span className="care-row-name">{visit.sessionId ? t("hero.queue", { place: visit.position ?? "" }) : doctor(clinician)}</span>
          <span className="care-row-sub">{[when, clinic?.name].filter(Boolean).join(" · ")}</span>
          <span className="visually-hidden">
            {t("row.theVisit")}
            {dayLong(visit.startAt, lng)}
          </span>
        </span>
        {(label.asks || !AS_PLANNED.includes(visit.state)) && <span className={`chip chip-${label.tone}`}>{label.label}</span>}
        <ChevronRight size={18} />
      </Link>
    </li>
  );
}
