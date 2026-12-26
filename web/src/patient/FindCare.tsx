/**
 * Find care: who a patient can see, beside the booking itself (FR-DIR-01,
 * FR-DIR-07, FR-BKG-09).
 *
 * Redesigned 2026-12-26 after My visits. The list starts with "See a doctor",
 * the general line for somebody who does not know which specialist they need,
 * and every specialist is a card of their own with their next free time. On a
 * computer or a tablet the booking stands beside the list and opens on that
 * general line, so no specialist is put forward for no reason; on a phone the
 * list and the booking are two screens. What is open is in the address
 * (/find-care/queue, ?clinician=), so Back works and Home can link to it.
 *
 * A procedure is booked by staff (ADR 0025), so it is not offered here.
 */

import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { Notice, RippleButton, useRipples } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { FailureNotice } from "../components/FailureNotice";
import { ChipRow, FilterMenu } from "../components/FilterMenu";
import { ChevronRight, Clock, Search, Stethoscope, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { rank, SearchSuggest } from "../components/SearchSuggest";
import { freeWeek, shift } from "../components/WeekSlots";
import { useTier } from "../layout/fit";
import { BookDoctor } from "./BookDoctor";
import { useCareSearch } from "./careSearch";
import { useCareWords } from "./careWords";
import { type AppointmentType, type Clinician, clinicianName, clock, initials, specialistTypes, usePatientData } from "./data";
import { JoinQueue } from "./JoinQueue";
import { nextPlaces, queueUnits, type Session, useQueueSessions } from "./queueSessions";

export function FindCare({ queue: onQueue = false }: { queue?: boolean }) {
  const { t } = useTranslation("findCare");
  const { t: tv } = useTranslation("visitPage");
  const { state, reload } = usePatientData();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const wide = useTier() !== "mobile";

  const [query, setQuery] = useState(params.get("q") ?? "");
  const [specialty, setSpecialty] = useState<string | null>(params.get("specialty"));
  const [clinicId, setClinicId] = useState<string | null>(params.get("clinic"));
  const [language, setLanguage] = useState<string | null>(params.get("language"));
  const [menuOpen, setMenuOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const clear = () => {
    setQuery("");
    setSpecialty(null);
    setClinicId(null);
    setLanguage(null);
  };

  const data = state.status === "ready" ? state.data : undefined;
  const units = useMemo(() => queueUnits(data), [data]);
  const sessions = useQueueSessions(units);
  const open = (id: string) => navigate(`/find-care?clinician=${encodeURIComponent(id)}`);
  const { choices, groups } = useCareSearch(data, {
    clinician: (id) => {
      clear();
      open(id);
    },
    specialty: (name) => {
      setQuery("");
      setSpecialty(name);
    },
    clinic: (id) => {
      setQuery("");
      setClinicId(id);
    },
    language: (code) => {
      setQuery("");
      setLanguage(code);
    },
  });

  const clinicOf = (clinician?: Clinician) => data?.clinics.find((c) => c.clinicId === clinician?.clinicId);
  const listed = (data?.bookable ?? []).filter((c) => {
    if (specialty && c.specialty !== specialty) return false;
    if (clinicId && c.clinicId !== clinicId) return false;
    if (language && !c.languages.includes(language)) return false;
    // The same forgiving match the suggestions use, so a slip in the spelling still finds them.
    return !query.trim() || rank([c.givenName, c.familyName, c.specialty, clinicOf(c)?.name].filter(Boolean).join(" "), query) > 0;
  });
  const narrowed = Boolean(query.trim() || specialty || clinicId || language);
  const inMenu = [clinicId, language].filter(Boolean).length;
  const pages = usePages(listed, PAGE_ROWS, `${query}|${specialty}|${clinicId}|${language}`);

  // A link can name a doctor who takes no bookings: one of the day's queue, or
  // one who has left. It says so instead of quietly opening somebody else.
  const linked = onQueue ? null : params.get("clinician");
  const chosen = data?.bookable.find((c) => c.clinicianProfileId === linked);
  const lost = data && linked && !chosen && !data.incomplete ? linked : null;
  const lostDoctor = data?.clinicians.find((c) => c.clinicianProfileId === lost);
  const doctor = chosen ?? (wide && !onQueue && !units.length ? data?.bookable[0] : undefined);
  const queueOpen = !doctor && (onQueue || (wide && units.length > 0));
  const pane = doctor ? doctor.clinicianProfileId : queueOpen ? "queue" : null;

  // On a phone the list and a doctor share a path, so the window is moved by
  // hand: a booking opens at its top, and the list where it was left.
  const listAt = useRef(0);
  const opened = useRef(pane);
  useLayoutEffect(() => {
    if (wide || opened.current === pane) return;
    window.scrollTo(0, pane ? 0 : listAt.current);
    opened.current = pane;
  }, [pane, wide]);

  if (state.status === "failed") return <FailureNotice message={state.message} onRetry={() => void reload()} />;
  if (!data) {
    return (
      <div className="my-visits" aria-busy="true">
        <LoadingPane label={t("list.loading")} />
      </div>
    );
  }

  const list = (
    <section
      className="visit-list care-list"
      aria-labelledby="find-title"
      onClickCapture={() => {
        listAt.current = window.scrollY;
      }}
    >
      <h1 id="find-title">{t("title")}</h1>
      {data.bookable.length > 0 && (
        <>
          <SearchSuggest
            className="top-search"
            label={t("search.label")}
            placeholder={t("search.hint")}
            value={query}
            onChange={setQuery}
            groups={groups}
          />
          <ChipRow
            label={t("filter.specialty")}
            options={choices.specialties}
            value={specialty}
            onChange={setSpecialty}
            onMore={() => setMenuOpen(true)}
            moreRef={more}
            moreActive={inMenu}
            moreAlways
          />
        </>
      )}
      <FilterMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchor={more}
        title={t("filter.title")}
        sections={[
          { id: "specialty", label: t("filter.specialty"), options: choices.specialties, value: specialty, onChange: setSpecialty },
          {
            id: "clinic",
            label: t("filter.unit"),
            options: choices.clinics,
            value: clinicId,
            onChange: setClinicId,
            allLabel: t("filter.anyUnit"),
          },
          {
            id: "language",
            label: t("filter.language"),
            options: choices.languages,
            value: language,
            onChange: setLanguage,
            allLabel: t("filter.anyLanguage"),
          },
        ]}
        results={t("filter.results", { count: listed.length })}
        onClear={() => {
          setSpecialty(null);
          setClinicId(null);
          setLanguage(null);
        }}
      />

      {data.incomplete ? (
        <FailureNotice message={tv("directoryUnread")} onRetry={() => void reload()} />
      ) : lost ? (
        <Notice tone="info">{lostDoctor ? tv("notBookable", { doctor: clinicianName(lostDoctor) }) : t("list.gone")}</Notice>
      ) : null}

      {/* Somebody who is searching has a doctor in mind: their results come first. */}
      {units.length > 0 && !narrowed && <GeneralCard sessions={sessions.sessions} failed={sessions.failed} on={wide && pane === "queue"} />}
      {listed.length > 0 && (
        <>
          <h2>{t("list.title")}</h2>
          <ul aria-label={t("list.label")}>
            {pages.shown.map((clinician) => (
              <DoctorCard
                key={clinician.clinicianProfileId}
                clinician={clinician}
                unit={clinicOf(clinician)?.name}
                type={specialistTypes(data.types, clinician.clinicId)[0]}
                on={wide && doctor === clinician}
              />
            ))}
          </ul>
        </>
      )}
      {!listed.length && narrowed && data.bookable.length > 0 && (
        <EmptyState icon={Search} title={t("list.match")} body={t("list.matchBody")}>
          <RippleButton className="account-change" onClick={clear}>
            {t("list.clear")}
          </RippleButton>
        </EmptyState>
      )}
      {!data.bookable.length && !data.incomplete && <EmptyState icon={Stethoscope} title={t("list.none")} body={t("list.noneBody")} />}
      {listed.length > PAGE_ROWS && (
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
  );

  return (
    <div className="my-visits find-care" data-step={wide ? (pane ? "both" : "none") : pane ? "visit" : "list"}>
      {(wide || !pane) && list}
      {doctor ? (
        <BookDoctor
          key={doctor.clinicianProfileId}
          clinician={doctor}
          data={data}
          reload={reload}
          phone={!wide}
          onOther={() => {
            clear();
            navigate("/find-care");
          }}
        />
      ) : (
        queueOpen && <JoinQueue key="queue" data={data} reload={reload} units={units} sessions={sessions} phone={!wide} />
      )}
    </div>
  );
}

function Card({ to, on, className = "", children }: { to: string; on: boolean; className?: string; children: ReactNode }) {
  const { start, layer } = useRipples();
  return (
    <Link
      className={`visit-item care-item${on ? " visit-item-on" : ""} ${className}`.trim()}
      to={to}
      aria-current={on ? "true" : undefined}
      onPointerDown={start}
    >
      {layer}
      {children}
      <ChevronRight size={18} />
    </Link>
  );
}

/** The general line, and when it has a place. It says only what the sessions say: unread, nothing about places. */
function GeneralCard({ sessions, failed, on }: { sessions: Session[] | null; failed: boolean; on: boolean }) {
  const { t, part } = useCareWords();
  const next = nextPlaces(sessions ?? []);
  const places =
    sessions === null
      ? failed
        ? null
        : t("general.checking")
      : next
        ? t("general.next", { when: part(next) })
        : t(sessions.length ? "general.full" : "general.none");
  return (
    <Card to="/find-care/queue" on={on} className="care-general">
      <span className="care-face-small" aria-hidden="true">
        <Users size={24} />
      </span>
      <span className="visit-item-text">
        <span className="visit-item-name">{t("general.title")}</span>
        <span className="visit-item-where">{t("general.sub")}</span>
        {places && (
          <span className="care-free" key={places}>
            <Clock size={15} />
            {places}
          </span>
        )}
      </span>
    </Card>
  );
}

const DAYS_AHEAD = 6;

/** The first free time in the week ahead: undefined while it is read, null when there is none. */
const useNextFree = (clinician: Clinician, type: AppointmentType | undefined) => {
  const card = useRef<HTMLLIElement>(null);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    if (!type || !card.current) return;
    let live = true;
    const read = () => {
      const today = clock.isoDate(new Date());
      freeWeek(clinician.clinicianProfileId, type.appointmentTypeId, today, shift(today, DAYS_AHEAD))
        .then((days) => {
          const first = Object.keys(days)
            .sort()
            .flatMap((date) => days[date] ?? [])[0];
          if (live) setNext(first?.startAt ?? null);
        })
        .catch(() => live && setUnread(true));
    };
    // Asked for once the card is in sight: a hospital can have fifty doctors.
    if (typeof IntersectionObserver === "undefined") {
      read();
      return () => {
        live = false;
      };
    }
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      read();
    });
    seen.observe(card.current);
    return () => {
      live = false;
      seen.disconnect();
    };
  }, [clinician.clinicianProfileId, type?.appointmentTypeId]);
  return { card, next, unread };
};

/** One doctor: who they are and their next free time. Nothing scores them (FR-DIR-07). */
function DoctorCard({
  clinician,
  unit,
  type,
  on,
}: {
  clinician: Clinician;
  unit: string | undefined;
  type: AppointmentType | undefined;
  on: boolean;
}) {
  const { t, at } = useCareWords();
  const { card, next, unread } = useNextFree(clinician, type);
  return (
    <li ref={card}>
      <Card to={`/find-care?clinician=${encodeURIComponent(clinician.clinicianProfileId)}`} on={on}>
        <span className="care-face-small" aria-hidden="true">
          {initials(clinician.givenName, clinician.familyName)}
        </span>
        <span className="visit-item-text">
          <span className="visit-item-name">{clinicianName(clinician)}</span>
          <span className="visit-item-where">{[clinician.specialty, unit].filter(Boolean).join(" · ")}</span>
          {!unread && (
            <span className={`care-free${next === null ? " care-free-none" : ""}`} key={String(next)}>
              <Clock size={15} />
              {next ? t("list.free", { when: at(next) }) : t(next === null ? "list.full" : "list.checking")}
            </span>
          )}
        </span>
      </Card>
    </li>
  );
}
