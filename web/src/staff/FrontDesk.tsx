/**
 * The receptionist's day (redesigned 2026-12-23, and again the same day from
 * the owner's notes): who is still to come, who is here, and who never showed.
 *
 * Everything stands apart: a tile for each day, a tab for each group, and a
 * card for each visit with its own button, never rows packed in one box. On a
 * phone the next arrival is the blue card at the head of the list, and booking
 * is in the bar, so nothing floats over a button. On a wide screen the person
 * chosen stays open beside the list.
 *
 * Moving and cancelling stay on the visit itself.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import type { Me } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { EmptyState } from "../components/EmptyState";
import { Calendar, Check, ChevronRight, Clock, Close, Plus, Pulse, Search, User, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { rank, SearchSuggest } from "../components/SearchSuggest";
import { useTier } from "../layout/fit";
import { dayLong, dayShort } from "../patient/homeText";
import { CameOrNot, Days, Facts, MainAction, Statement, useDay, useStanding, VisitCard } from "./dayParts";
import { doctor, fullName, joinDirectory, noonOf, useStaffData } from "./data";
import { groupOf, minutesLate, sortDay } from "./deskView";
import { runsQueue } from "./Queue";
import { Snackbar } from "./Snackbar";

type Show = "due" | "here" | "check" | "all";
const SHOWS: readonly Show[] = ["due", "here", "check", "all"];
/** The tabs. "check" is a question with a card of its own, there only while it has someone to ask about. */
const TABS = ["due", "here", "all"] as const;

export function FrontDesk({ me }: { me: Me }) {
  const { t, i18n } = useTranslation("desk");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state: directory } = useStaffData();
  const navigate = useNavigate();
  const phone = useTier() === "mobile";
  const data = directory.status === "ready" ? directory.data : undefined;

  const { params, go, date, isToday, toDay, state, reload, visits, named, record, busy, failed, said, hush } = useDay("RECEPTIONIST", me);
  const standing = useStanding();

  const [query, setQuery] = useState("");
  // A phone keeps the search behind its button until it is asked for.
  const [searching, setSearching] = useState(false);
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    if (searching) top.current?.querySelector("input")?.focus();
  }, [searching]);
  const chosen = params.get("clinician");
  const theirs = useMemo(() => visits.filter((a) => !chosen || a.clinicianProfileId === chosen), [visits, chosen]);
  const day = sortDay(theirs);

  const asked = params.get("show") as Show | null;
  const show: Show = !isToday ? "all" : asked && SHOWS.includes(asked) ? asked : "due";
  const words = query.trim();
  const listed = words
    ? day.all.filter((a) => {
        const { clinician, type } = joinDirectory(data, a);
        return rank([named(a), a.reference, doctor(clinician, ""), type?.name ?? ""].join(" "), words) > 0;
      })
    : day[show];
  const pages = usePages(listed, PAGE_ROWS, `${date}|${show}|${chosen}|${words}`);
  const selected =
    day.all.find((a) => a.appointmentId === params.get("visit")) ??
    (isToday && !words && (show === "due" || show === "all") ? day.next : undefined) ??
    listed[0];

  const clinicians = useMemo(
    () =>
      (data?.clinicians ?? [])
        .filter((c) => c.clinicId === me.clinicId)
        .map((c) => ({
          id: c.clinicianProfileId,
          label: doctor(c),
          match: fullName(c),
          hint: t("search.theirDay"),
          onPick: () => {
            setQuery("");
            go({ clinician: c.clinicianProfileId, visit: null });
          },
        })),
    [data, me.clinicId, t, params],
  );
  const chosenName = chosen ? doctor(data?.clinicians.find((c) => c.clinicianProfileId === chosen)) : null;
  const queue = runsQueue(data?.types ?? [], me.clinicId);
  const week = `/console/week?date=${date}${chosen ? `&clinician=${chosen}` : ""}`;

  const search = (
    <SearchSuggest
      className="top-search"
      label={t("search.label")}
      placeholder={t("search.label")}
      value={query}
      onChange={setQuery}
      groups={[{ id: "clinicians", label: t("search.clinicians"), icon: User, items: clinicians }]}
    />
  );
  const heading = <h1>{isToday ? t("day.today", { day: dayShort(noonOf(date), lng) }) : dayShort(noonOf(date), lng)}</h1>;
  const backToToday = !isToday && (
    <RippleButton className="desk-today" onClick={() => toDay(null)}>
      {t("day.back")}
    </RippleButton>
  );
  const pickDay = <DatePickerMenu value={date} label={t("day.pick")} buttonClass="icon-button" align="end" onChange={toDay} />;
  const toWeek = (
    <Link className="desk-week" to={week}>
      {t("week")}
    </Link>
  );

  const onAnswer = (visit: (typeof theirs)[number]) => (came: boolean) => void record(visit, came ? "arrive" : "no-show");
  const selectedGroup = selected && groupOf(selected);
  const tag = () => {
    if (!selected) return "";
    if (!isToday || selected !== day.next) return standing(selected, isToday)?.text ?? t("standing.due");
    const late = minutesLate(selected);
    return late ? t("open.nextLate", { count: late }) : t("open.next");
  };
  return (
    <div className="desk">
      {phone ? (
        <>
          <header className="care-bar" ref={top}>
            {searching ? (
              <>
                {search}
                <RippleButton
                  className="icon-button"
                  aria-label={t("search.close")}
                  onClick={() => {
                    setQuery("");
                    setSearching(false);
                  }}
                >
                  <Close size={20} />
                </RippleButton>
              </>
            ) : (
              <>
                <span className="care-logo" aria-hidden="true">
                  <Pulse size={20} />
                </span>
                <span className="care-wordmark">ATRIA</span>
                <RippleButton className="icon-button" aria-label={t("search.open")} onClick={() => setSearching(true)}>
                  <Search size={21} />
                </RippleButton>
                <Link className="desk-book" to="/console/book" aria-label={t("book")}>
                  <Plus size={18} />
                  {t("bookShort")}
                </Link>
              </>
            )}
          </header>
          <div className="desk-head">
            {heading}
            {backToToday}
            {pickDay}
            {toWeek}
          </div>
        </>
      ) : (
        <header className="desk-bar">
          {heading}
          {backToToday}
          {pickDay}
          {toWeek}
          {search}
          {queue && (
            <Link className="desk-queue" to="/console/queue">
              {t("queue")}
            </Link>
          )}
          <Link className="desk-book" to="/console/book">
            <Plus size={19} />
            {t("book")}
          </Link>
        </header>
      )}
      <Days date={date} lng={lng} swipe={phone} onPick={toDay} />

      {failed && <Notice tone="error">{failed}</Notice>}

      {state.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : state.status === "failed" ? (
        <EmptyState icon={Calendar} title={t("broken.title")} body={t("broken.body")}>
          <button type="button" className="account-change" onClick={() => reload()}>
            {t("tryAgain")}
          </button>
        </EmptyState>
      ) : !day.all.length ? (
        <NoVisits
          today={isToday}
          day={dayLong(noonOf(date), lng)}
          clinician={chosenName}
          onEveryone={() => go({ clinician: null })}
          queue={queue}
        />
      ) : (
        <div className="desk-cols">
          <section className="desk-list" aria-label={t("list")}>
            {isToday && !words && day.check.length > 0 && (
              <RippleButton
                className={`desk-ask${show === "check" ? " desk-ask-on" : ""}`}
                aria-pressed={show === "check"}
                onClick={() => go({ show: show === "check" ? null : "check", visit: null })}
              >
                <Clock size={20} />
                <span>
                  <b>{t("show.check")}</b>
                  {t("ask", { count: day.check.length })}
                </span>
                <ChevronRight size={18} />
              </RippleButton>
            )}
            {isToday && !words && (
              <div className="desk-tabs" role="group" aria-label={t("filters")}>
                {TABS.map((id) => (
                  <RippleButton
                    key={id}
                    className={`desk-tab${show === id ? " desk-tab-on" : ""}`}
                    aria-pressed={show === id}
                    onClick={() => go({ show: id === "due" ? null : id, visit: null })}
                  >
                    {t(`show.${id}`)} <span className="desk-count">{day[id].length}</span>
                  </RippleButton>
                ))}
              </div>
            )}
            {chosenName && !words && (
              <RippleButton
                className="desk-who"
                onClick={() => go({ clinician: null, visit: null })}
                aria-label={t("everyone", { name: chosenName })}
              >
                {chosenName}
                <Close size={14} />
              </RippleButton>
            )}
            {listed.length > 0 ? (
              <>
                <ul className="desk-cards" aria-label={t("list")}>
                  {pages.shown.map((visit) => (
                    <DeskCard
                      key={visit.appointmentId}
                      visit={visit}
                      name={named(visit)}
                      on={!phone && visit === selected}
                      next={phone && isToday && !words && visit === day.next}
                      today={isToday}
                      busy={busy}
                      onOpen={() =>
                        phone ? navigate(`/console/visits/${visit.appointmentId}?date=${date}`) : go({ visit: visit.appointmentId })
                      }
                      onArrive={() => void record(visit, "arrive")}
                      onAnswer={phone ? onAnswer(visit) : undefined}
                    />
                  ))}
                </ul>
                {pages.pages > 1 && (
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
              </>
            ) : words ? (
              <EmptyState icon={Search} title={t("noMatch.title", { words })} body={t("noMatch.body")}>
                <Link className="account-change" to="/console/patients">
                  {t("noMatch.register")}
                </Link>
              </EmptyState>
            ) : (
              <NothingIn show={show} check={day.check.length} onCheck={() => go({ show: "check", visit: null })} />
            )}
          </section>

          {!phone && selected && (
            <aside className="desk-open" aria-label={t("open.label")}>
              <Statement key={selected.appointmentId} visit={selected} name={named(selected)} tag={tag()} date={date}>
                {isToday && selectedGroup === "due" && (
                  <MainAction text={t("arrived")} busy={busy !== null} onPress={() => void record(selected, "arrive")} />
                )}
                {selectedGroup === "check" && <CameOrNot busy={busy !== null} onAnswer={onAnswer(selected)} />}
              </Statement>
              <Facts visit={selected} lng={lng} />
            </aside>
          )}
        </div>
      )}

      <Snackbar message={said} onDone={hush} />
    </div>
  );
}

/** The shared card in the desk's words: with whom, and "Arrived" while they are expected. */
function DeskCard({
  visit,
  name,
  on,
  next,
  today: isToday,
  busy,
  onOpen,
  onArrive,
  onAnswer,
}: {
  visit: Parameters<typeof VisitCard>[0]["visit"];
  name: string;
  on: boolean;
  next: boolean;
  today: boolean;
  busy: string | null;
  onOpen: () => void;
  onArrive: () => void;
  onAnswer?: (came: boolean) => void;
}) {
  const { t } = useTranslation("desk");
  const { state: directory } = useStaffData();
  const { clinician, type } = joinDirectory(directory.status === "ready" ? directory.data : undefined, visit);
  const group = groupOf(visit);
  const standing = useStanding()(visit, isToday) ?? (next ? { text: t("open.next"), tone: "next" } : null);
  return (
    <VisitCard
      visit={visit}
      name={name}
      detail={[visit.sessionId ? t("place", { place: visit.position ?? "" }) : clinician && doctor(clinician), type?.name]}
      standing={standing}
      on={on}
      blue={next}
      busy={busy}
      onOpen={onOpen}
      act={isToday && group === "due" ? { text: t("arrived"), named: t("arrivedNamed", { name }), run: onArrive } : undefined}
      onAnswer={group === "check" ? onAnswer : undefined}
    />
  );
}

/** A day with nobody booked: what this page will hold, and how to fill it. */
function NoVisits({
  today: isToday,
  day,
  clinician,
  onEveryone,
  queue,
}: {
  today: boolean;
  day: string;
  clinician: string | null;
  onEveryone: () => void;
  queue: boolean;
}) {
  const { t } = useTranslation("desk");
  return (
    <EmptyState
      icon={Calendar}
      title={clinician ? t("none.clinician", { name: clinician }) : isToday ? t("none.today") : t("none.day", { day })}
      body={t("none.body")}
    >
      <span className="desk-empty-acts">
        {clinician ? (
          <button type="button" className="account-change" onClick={onEveryone}>
            {t("none.everyone")}
          </button>
        ) : (
          <Link className="account-change" to="/console/book">
            {t("book")}
          </Link>
        )}
        {queue && (
          <Link className="account-change" to="/console/queue">
            {t("queue")}
          </Link>
        )}
      </span>
    </EmptyState>
  );
}

/** A filter with nobody in it, on a day that has visits. */
function NothingIn({ show, check, onCheck }: { show: Show; check: number; onCheck: () => void }) {
  const { t } = useTranslation("desk");
  return (
    <EmptyState
      icon={show === "here" ? Users : Check}
      title={t(`empty.${show}`)}
      body={show === "due" && check > 0 ? t("empty.dueCheck", { count: check }) : t(`empty.${show}Body`)}
    >
      {show === "due" && check > 0 && (
        <button type="button" className="account-change" onClick={onCheck}>
          {t("empty.checkNow")}
        </button>
      )}
    </EmptyState>
  );
}
