/**
 * My visits: what is coming up, what is past, and one visit in full (FR-VIS-01
 * to FR-VIS-03, FR-VIS-07).
 *
 * Redesigned 2026-12-26 after Home. Each visit is its own card, and the one
 * that waits for the patient's answer (answers.ts) comes first, whatever its
 * date. On a computer or a tablet the list and the chosen visit stand side by
 * side; on a phone they are two screens, the visit with a way back. With no
 * visit to stand beside the list, what will be here takes the whole width.
 *
 * Searching and filtering are offered once there are enough visits to look
 * through, and the list is paged rather than scrolled without end.
 *
 * Moving and cancelling open over the page from the address (?move=1,
 * ?cancel=1), so Back closes them and Home can link to them.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { Notice, RippleButton, useRipples } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { FailureNotice } from "../components/FailureNotice";
import { byPopularity, FilterMenu } from "../components/FilterMenu";
import {
  Alert,
  Bell,
  Building,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  Pin,
  Search,
  Stethoscope,
  User,
} from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { MoveVisit } from "../components/MoveVisit";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { rank, SearchSuggest, type SuggestionGroup } from "../components/SearchSuggest";
import { DateTile } from "../components/VisitLine";
import { useTier } from "../layout/fit";
import { type Ask, askOf } from "./answers";
import { CancelVisit } from "./CancelVisit";
import {
  ACTIVE_STATES,
  type Appointment,
  clinicianName,
  clock,
  join,
  type Loaded,
  past,
  ticketWaits,
  upcoming,
  useContact,
  usePatientData,
} from "./data";
import { VisitDetail } from "./VisitDetail";
import { AS_PLANNED, isRequest, useVisitWords } from "./visitWords";

/** Visits before a search is worth its room: fewer are read at a glance. */
const SEARCH_FROM = 8;

export function Visits() {
  const { t } = useTranslation("visits");
  const { t: tv } = useTranslation("visitPage");
  const words = useVisitWords();
  const { state, reload } = usePatientData();
  const contact = useContact();
  const { id } = useParams();
  const wide = useTier() !== "mobile";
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
  const chosen = data?.appointments.find((a) => a.appointmentId === id);
  const tab = params.get("show") === "past" || (chosen && !ahead.includes(chosen) && !asking.includes(chosen)) ? "past" : "upcoming";
  const inTab = tab === "past" ? earlier : [...asking, ...ahead];

  const [query, setQuery] = useState("");
  const [specialty, setSpecialty] = useState<string | null>(null);
  const [clinicianId, setClinicianId] = useState<string | null>(null);
  const [clinicId, setClinicId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const clear = () => {
    setQuery("");
    setSpecialty(null);
    setClinicianId(null);
    setClinicId(null);
  };

  // What this patient's visits have in them, most visited first.
  const joined = useMemo(() => (data ? data.appointments.map((a) => ({ a, ...join(data, a) })) : []), [data]);
  const specialties = byPopularity(joined, (j) => j.clinician?.specialty);
  const clinicians = byPopularity(joined, (j) => j.clinician?.clinicianProfileId).map((o) => ({
    ...o,
    label: clinicianName(joined.find((j) => j.clinician?.clinicianProfileId === o.id)?.clinician),
  }));
  const units = byPopularity(joined, (j) => j.clinic?.clinicId).map((o) => ({
    ...o,
    label: joined.find((j) => j.clinic?.clinicId === o.id)?.clinic?.name ?? o.id,
  }));
  const filters = [specialty, clinicianId, clinicId].filter(Boolean).length;
  const shown = inTab.filter((appointment) => {
    const { clinician, clinic } = data ? join(data, appointment) : {};
    if (specialty && clinician?.specialty !== specialty) return false;
    if (clinicianId && clinician?.clinicianProfileId !== clinicianId) return false;
    if (clinicId && clinic?.clinicId !== clinicId) return false;
    if (!query.trim()) return true;
    const text = [clinicianName(clinician), clinician?.specialty, clinic?.name, appointment.reference].filter(Boolean).join(" ");
    return rank(text, query) > 0;
  });
  const pages = usePages(shown, PAGE_ROWS, `${tab}|${query}|${specialty}|${clinicianId}|${clinicId}`);
  const group = (
    key: "clinicians" | "specialties" | "units",
    icon: SuggestionGroup["icon"],
    options: typeof units,
    pick: (id: string) => void,
  ): SuggestionGroup => ({
    id: key,
    label: t(`search.${key}`),
    icon,
    items: options.map((o) => ({
      id: o.id,
      label: o.label,
      hint: t("search.visits", { count: o.count }),
      onPick: () => {
        setQuery("");
        pick(o.id);
      },
    })),
  });

  const selected = chosen ?? (wide ? (shown[0] ?? inTab[0]) : undefined);
  const open = selected && ACTIVE_STATES.includes(selected.state) ? selected : undefined;
  const at = (visit: Appointment) => ({
    day: words.day(visit.startAt),
    time: clock.time(visit.startAt),
    reference: visit.reference,
  });

  /** After an answer the page stays on that visit, wherever it now sorts in the list. */
  async function settle(id: string, text: string) {
    navigate({ pathname: `/visits/${id}`, search: params.toString() }, { replace: true });
    await reload();
    setDone({ id, text });
    navigate(`/visits/${id}`, { replace: true });
  }

  function choose(which: "upcoming" | "past") {
    setDone(null);
    clear();
    navigate(which === "past" ? "/visits?show=past" : "/visits");
  }

  if (state.status === "failed") return <FailureNotice message={state.message} onRetry={() => void reload()} />;
  if (!data) {
    return (
      <div className="my-visits" aria-busy="true">
        <LoadingPane label={t("loading")} />
      </div>
    );
  }

  const asked = pages.shown.filter((a) => asking.includes(a));
  const rest = pages.shown.filter((a) => !asking.includes(a));
  const searching = data.appointments.length >= SEARCH_FROM || query !== "" || filters > 0;
  const cards = (visits: Appointment[]) =>
    visits.map((visit) => (
      <VisitCard key={visit.appointmentId} visit={visit} data={data} ask={askFor(visit)} on={wide && visit === selected} />
    ));

  const list = (
    <section className="visit-list" aria-labelledby="visits-title">
      <h1 id="visits-title">{t("title")}</h1>
      <div className="visit-tabs" role="tablist" aria-label={t("tabs")}>
        <span className="visit-tabs-pill" aria-hidden="true" data-at={tab} />
        {(["upcoming", "past"] as const).map((which) => (
          <button key={which} type="button" role="tab" aria-selected={tab === which} onClick={() => choose(which)}>
            {t(which === "past" ? "past" : "coming")}
          </button>
        ))}
      </div>
      {searching && (
        <SearchSuggest
          className="top-search"
          label={t("search.label")}
          placeholder={t("search.hint")}
          value={query}
          onChange={setQuery}
          groups={[
            group("clinicians", User, clinicians, setClinicianId),
            group("specialties", Stethoscope, specialties, setSpecialty),
            group("units", Building, units, setClinicId),
          ]}
          trailing={
            <button
              ref={filterButton}
              type="button"
              className={`filter-button${menuOpen || filters ? " filter-on" : ""}`}
              aria-label={t("filter.open")}
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
            >
              <Filter size={17} />
            </button>
          }
        />
      )}
      <FilterMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchor={filterButton}
        title={t("filter.title")}
        sections={[
          { id: "specialty", label: t("filter.specialty"), options: specialties, value: specialty, onChange: setSpecialty },
          {
            id: "clinician",
            label: t("filter.clinician"),
            options: clinicians,
            value: clinicianId,
            onChange: setClinicianId,
            allLabel: t("filter.anyClinician"),
          },
          { id: "clinic", label: t("filter.unit"), options: units, value: clinicId, onChange: setClinicId, allLabel: t("filter.anyUnit") },
        ]}
        results={t("filter.results", { count: shown.length })}
        onClear={clear}
      />

      {asked.length > 0 && (
        <>
          <h2 id="visits-asking">{t("needs")}</h2>
          <ul aria-labelledby="visits-asking">{cards(asked)}</ul>
        </>
      )}
      {asked.length > 0 && rest.length > 0 && <h2>{t("coming")}</h2>}
      {rest.length > 0 && <ul aria-label={t(tab === "past" ? "past" : "coming")}>{cards(rest)}</ul>}
      {!shown.length && inTab.length > 0 && (
        <EmptyState icon={Search} title={t("empty.match")} body={t("empty.matchBody")}>
          <RippleButton className="account-change" onClick={clear}>
            {t("empty.clear")}
          </RippleButton>
        </EmptyState>
      )}
      {!inTab.length && <NoVisits past={tab === "past"} ever={data.appointments.length > 0} wide={wide} />}
      {shown.length > PAGE_ROWS && (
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
    <div className="my-visits" data-step={wide ? (selected ? "both" : "none") : chosen ? "visit" : "list"}>
      {(wide || !chosen) && list}
      {selected && (
        <section className="visit-open" aria-label={t("details")} key={selected.appointmentId}>
          {!wide && (
            <header className="visit-bar">
              <Link className="icon-button" to={`/visits${tab === "past" ? "?show=past" : ""}`} aria-label={t("back")}>
                <ChevronLeft size={22} />
              </Link>
              <h1>{t("details")}</h1>
            </header>
          )}
          {done?.id === selected.appointmentId && (
            <div ref={doneAt}>
              <Notice tone="success">{done.text}</Notice>
            </div>
          )}
          <VisitDetail
            appointment={selected}
            onCancel={() => setParams({ cancel: "1" })}
            onMove={() => setParams({ move: "1" })}
            onMoved={(moved) => settle(selected.appointmentId, t("said.booked", at(moved)))}
            onConfirmed={() => settle(selected.appointmentId, t("said.confirmed"))}
          />
        </section>
      )}

      {params.get("move") === "1" && open && (
        <MoveVisit
          appointment={open}
          type={join(data, open).type}
          who={{ label: words.doctor(join(data, open).clinician) }}
          withWhom={join(data, open).clinic?.name ?? ""}
          byStaff={false}
          onClose={() => setParams({})}
          onMoved={(moved) =>
            settle(open.appointmentId, `${t(contact.email ? "said.movedEmail" : "said.moved", at(moved))} ${tv("move.calendar")}`)
          }
        />
      )}
      {params.get("cancel") === "1" && open && (
        <CancelVisit appointment={open} onClose={() => setParams({})} onCancelled={(message) => settle(open.appointmentId, message)} />
      )}
    </div>
  );
}

/** Nothing in this list: what will be here and how it starts. Over the whole width where there is room, as on Home. */
function NoVisits({ past: gone, ever, wide }: { past: boolean; ever: boolean; wide: boolean }) {
  const { t } = useTranslation("visits");
  const title = t(gone ? "empty.past" : ever ? "empty.coming" : "empty.none");
  const body = t(gone ? "empty.pastBody" : ever ? "empty.comingBody" : "empty.noneBody");
  const start = !gone && (
    <div className="visit-start">
      <Link className="visit-yes" to="/find-care/queue">
        {t("empty.doctor")}
      </Link>
      <Link className="account-change" to="/find-care">
        {t("empty.care")}
      </Link>
    </div>
  );
  const Shape = gone ? Clock : Calendar;
  if (!wide) {
    return (
      <EmptyState icon={Shape} title={title} body={body}>
        {start}
      </EmptyState>
    );
  }
  return (
    <div className="visit-none">
      <section className={`care-next visit-says visit-says-${gone ? "off" : "on"}`} aria-labelledby="visits-none">
        <p className="care-eyebrow">{gone ? t("past").toUpperCase() : t("empty.tag")}</p>
        <h2 id="visits-none">{title}</h2>
        <p className="care-where">{body}</p>
        {start}
        <span className="care-ring" aria-hidden="true" />
        <span className="care-face" aria-hidden="true">
          <Shape size={72} />
        </span>
      </section>
      {!gone && (
        <ul aria-label={t("empty.shows")}>
          {(
            [
              [Clock, "empty.when"],
              [Pin, "empty.where"],
              [Bell, "empty.remind"],
            ] as const
          ).map(([Point, words]) => (
            <li key={words} className="visit-point">
              <span aria-hidden="true">
                <Point size={22} />
              </span>
              {t(words)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One visit in the list. The whole card opens it, and a label shows only when something is not as planned. */
function VisitCard({ visit, data, ask, on }: { visit: Appointment; data: Loaded; ask: Ask | null; on: boolean }) {
  const { t } = useTranslation("visits");
  const { t: th } = useTranslation("home");
  const words = useVisitWords();
  const { start, layer } = useRipples();
  const joined = join(data, visit);
  const standing = words.standing(visit, data);
  // One that is off gives no time to come at.
  const when = isRequest(visit)
    ? t("asked", { day: words.day(visit.createdAt) })
    : visit.state.endsWith("CANCELLED")
      ? t("was", { day: words.day(visit.startAt), time: clock.time(visit.startAt) })
      : visit.sessionId && ticketWaits(visit.state)
        ? `${words.near(visit.startAt)}, ${th("row.arrive", { time: clock.time(visit.startAt) })}`
        : words.at(visit.startAt);
  return (
    <li>
      <Link
        className={`visit-item${on ? " visit-item-on" : ""}${ask ? " visit-item-asks" : ""}`}
        to={`/visits/${visit.appointmentId}`}
        aria-current={on ? "true" : undefined}
        onPointerDown={start}
      >
        {layer}
        <DateTile instant={isRequest(visit) ? visit.createdAt : visit.startAt} lng={words.lng} />
        <span className="visit-item-text">
          <span className="visit-item-name">{words.name(visit, joined)}</span>
          {ask ? (
            <span className="visit-item-ask">
              <Alert size={15} />
              {words.asking(ask, visit)}
            </span>
          ) : (
            <>
              <span className="visit-item-when">{when}</span>
              <span className="visit-item-where">{[joined.clinician?.specialty, joined.clinic?.name].filter(Boolean).join(" · ")}</span>
            </>
          )}
          {ask ? (
            <span className="visit-item-do">
              {th(ask === "new-time" ? "newTime.choose" : ask === "call-unit" ? "newTime.see" : "hero.confirm")}
            </span>
          ) : (
            !AS_PLANNED.includes(visit.state) && <span className={`chip chip-${standing.tone}`}>{standing.label}</span>
          )}
        </span>
        <ChevronRight size={18} />
      </Link>
    </li>
  );
}
