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

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import type { Me } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Calendar, Check, ChevronRight, Clock, Close, Search, Users, Wallet } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { rank } from "../components/SearchSuggest";
import { useTier } from "../layout/fit";
import { dayLong } from "../patient/homeText";
import { CameOrNot, DayHead, DeskCard, Facts, MainAction, Statement, useDay, useStanding } from "./dayParts";
import { doctor, joinDirectory, noonOf, today, useStaffData } from "./data";
import { countDay, groupOf, minutesLate, sortDay } from "./deskView";
import { usePaymentsWaiting } from "./paymentsView";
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
  const payments = usePaymentsWaiting(isToday ? me : null);

  const [query, setQuery] = useState("");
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

  const chosenName = chosen ? doctor(data?.clinicians.find((c) => c.clinicianProfileId === chosen)) : null;
  const queue = runsQueue(data?.types ?? [], me.clinicId);
  const onAnswer = (visit: (typeof theirs)[number]) => (came: boolean) => void record(visit, came ? "arrive" : "no-show");
  const selectedGroup = selected && groupOf(selected);
  const tag = () => {
    if (!selected) return "";
    if (!isToday || selected !== day.next) return standing(selected, isToday)?.text ?? t("standing.due");
    const late = minutesLate(selected);
    return late ? t("open.nextLate", { count: late }) : t("open.next");
  };
  // Reached from here alone, and only while there is one (Payments.tsx).
  const unsettled = payments > 0 && (
    <Link className="desk-ask desk-ask-link" to="/console/payments">
      <Wallet size={20} />
      <span>
        <b>{t("payments")}</b>
        {t("paymentsWaiting", { count: payments })}
      </span>
      <ChevronRight size={18} />
    </Link>
  );
  return (
    <div className="desk">
      <DayHead
        me={me}
        phone={phone}
        date={date}
        onPick={toDay}
        clinician={chosen}
        query={query}
        onQuery={setQuery}
        onClinician={(id) => go({ clinician: id, visit: null })}
      />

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
        <>
          {unsettled}
          <NoVisits
            today={isToday}
            day={dayLong(noonOf(date), lng)}
            clinician={chosenName}
            onEveryone={() => go({ clinician: null })}
            queue={queue}
          />
        </>
      ) : (
        <div className="desk-cols">
          <section className="desk-list" aria-label={t("list")}>
            {!words && <DayCounts counts={countDay(theirs)} ahead={date > today()} queue={queue && isToday} />}
            {isToday && !words && (unsettled || day.check.length > 0) && (
              <div className="desk-asks">
                {unsettled}
                {day.check.length > 0 && (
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
              </div>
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

/** The day in one line of four numbers; where the unit runs a queue, the way to it. */
function DayCounts({ counts, ahead, queue }: { counts: ReturnType<typeof countDay>; ahead: boolean; queue: boolean }) {
  const { t } = useTranslation("desk");
  // Nobody has come to, or missed, a day that is still ahead.
  const parts = ahead ? (["booked"] as const) : (["booked", "arrived", "waiting", "missed"] as const);
  return (
    <div className="desk-sum">
      <ul aria-label={t("sum.label")}>
        {parts.map((id) => (
          <li key={id}>{t(`sum.${id}`, { count: counts[id] })}</li>
        ))}
      </ul>
      {queue && <Link to="/console/queue">{t("queue")}</Link>}
    </div>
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
