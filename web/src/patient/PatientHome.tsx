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
 *
 * One card is strong at a time (2026-12-26). It is the next visit, in blue,
 * unless a visit needs a new time: that one asks for something, so the next
 * visit is white until it is settled.
 */

import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import { Notice, useRipples } from "../components/controls";
import { Bell, Calendar, ChevronRight, Pin, Pulse, Repeat, Search, Stethoscope } from "../components/icons";
import { EmptyState } from "../components/EmptyState";
import { LoadingPane } from "../components/LoadingPane";
import { SearchSuggest } from "../components/SearchSuggest";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { useTier } from "../layout/fit";
import { AddToCalendar } from "./AddToCalendar";
import { AvailableToday, useFreeToday } from "./AvailableToday";
import { useCareSearch } from "./careSearch";
import {
  type Appointment,
  clock,
  directionsTo,
  initials,
  join,
  type Loaded,
  past,
  reminderAt,
  ticketWaits,
  upcoming,
  usePatientData,
} from "./data";
import { dayLong, dayNear, dayShort, monthTile } from "./homeText";
import { NewTimeNeeded, needingNewTime } from "./NewTimeNeeded";
import { SeeDoctor } from "./SeeDoctor";
import { AS_PLANNED, useVisitWords } from "./visitWords";

/** Visits listed before the rest are left to My visits. */
const ROWS = 4;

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
      <ThemeSwitcher />
      <LanguageSwitcher />
    </header>
  );
}

function SearchBar({ data }: { data?: Loaded }) {
  const { t } = useTranslation("home");
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  // Guesses from everything Find care can narrow by, and goes there already narrowed.
  const go = (name: string, value: string) => navigate(`/find-care?${name}=${encodeURIComponent(value)}`);
  const { groups } = useCareSearch(data, {
    clinician: (id) => go("clinician", id),
    specialty: (name) => go("specialty", name),
    clinic: (id) => go("clinic", id),
    language: (code) => go("language", code),
  });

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
        groups={groups}
      />
    </header>
  );
}

function Content({ data, phone }: { data: Loaded; phone: boolean }) {
  const { t } = useTranslation("home");
  const { doctor } = useVisitWords();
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

  // With nothing booked, who can see you today is the next step on every screen.
  const showFree = phone || !ahead.length;
  const free = useFreeToday(showFree);
  const first = free.open[0];

  return (
    <>
      <NewTimeNeeded visits={needTime} />
      {next ? <NextVisit visit={next} data={data} calm={needTime.length > 0} phone={phone} /> : !needTime.length && <NoVisit />}

      <nav className="care-services" aria-label={t("services.label")}>
        {phone && <h2 className="care-part">{t("services.title")}</h2>}
        <SeeDoctor short={phone} />
        <Service
          to="/find-care"
          icon={<Calendar size={21} />}
          title={t("services.choose")}
          detail={first ? t("services.from", { time: clock.time(first.at) }) : t("services.bookSub")}
        />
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

      {showFree && <AvailableToday free={free} />}
    </>
  );
}

/**
 * The next visit as one statement: when, with whom, and the ways to act on it.
 * `calm` takes its colour away while another visit waits for a new time.
 */
function NextVisit({ visit, data, calm, phone }: { visit: Appointment; data: Loaded; calm: boolean; phone: boolean }) {
  const { t } = useTranslation("home");
  const { lng, name, standing: status } = useVisitWords();
  const joined = join(data, visit);
  const { clinician, clinic } = joined;
  const standing = status(visit, data);
  const reminder = ["ARRIVED", "IN_CONSULTATION"].includes(visit.state) ? undefined : reminderAt(visit, data.reminderLeadHours);
  // On a phone the calm card stands under its own heading, as the parts below it do.
  const plain = calm && phone;

  const card = (
    <>
      {!plain && <p className="care-eyebrow">{t("hero.tag", { status: standing.label.toUpperCase() })}</p>}
      {/* The day and the hour each stay whole. */}
      <h2 className="care-when">
        <span>
          {dayNear(t, visit.startAt, lng)}
          <span className="care-comma">,</span>
        </span>{" "}
        <span>{clock.time(visit.startAt)}</span>
      </h2>
      {/* A queue place reads as the other lists put it: the queue and the place. */}
      <p className="care-who">{name(visit, joined)}</p>
      <p className="care-where">{[clinician?.specialty, clinic?.name].filter(Boolean).join(" · ")}</p>
      {plain && (standing.asks || !AS_PLANNED.includes(visit.state)) && (
        <span className={`chip chip-${standing.tone}`}>{standing.label}</span>
      )}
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
        {/* The visit's own page has it too, where there is no room here. */}
        {!plain && (
          <AddToCalendar appointment={visit} joined={joined} className="care-action">
            <Calendar size={18} />
            <span>{t("hero.calendar")}</span>
          </AddToCalendar>
        )}
      </div>
    </>
  );
  if (plain)
    return (
      <section className="care-after" aria-label={t("hero.label")}>
        <p className="care-part">{t("hero.next")}</p>
        <div className="care-next care-calm">{card}</div>
      </section>
    );
  return (
    <section className={`care-next${calm ? " care-calm" : ""}`} aria-label={t("hero.label")}>
      {card}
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
  const { t } = useTranslation("home");
  const { lng, name, standing: status } = useVisitWords();
  const { start, layer } = useRipples();
  const joined = join(data, visit);
  const { clinic } = joined;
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
          <span className="care-row-name">{name(visit, joined)}</span>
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
