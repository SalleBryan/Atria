/**
 * The receptionist's day: who is still to come, who is here, and who never
 * showed (rebuilt 2026-12-26 to one clear order of importance).
 *
 * One card is blue: the next arrival, or on a wide screen the visit chosen
 * from the list, while there is something to record about it. What is left to
 * settle is one line over it. The rest are short cards with one button. The
 * day in numbers (FR-STF-02) stands beside the tabs, and on a phone with the
 * whole day's list, without the ones that are nought.
 *
 * Moving and cancelling stay on the visit itself.
 */

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import type { Me } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Alert, Calendar, Check, ChevronRight, Clock, Close, Search, Users, Wallet } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { RowActions } from "../components/RowActions";
import { rank } from "../components/SearchSuggest";
import { Tabs } from "../components/Tabs";
import { useTier } from "../layout/fit";
import { clock } from "../patient/data";
import { dayLong } from "../patient/homeText";
import { CameOrNot, DayHead, Facts, MainAction, NowCard, useDay, useStanding, VisitRow } from "./dayParts";
import { doctor, joinDirectory, noonOf, today, useStaffData } from "./data";
import { countDay, groupOf, minutesLate, sortDay } from "./deskView";
import { usePaymentsWaiting } from "./paymentsView";
import { runsQueue } from "./Queue";
import { Snackbar } from "./Snackbar";

type Show = "due" | "here" | "check" | "all";
const SHOWS: readonly Show[] = ["due", "here", "check", "all"];
/** The tabs. "check" is opened from the line of what is left to settle, and has a tab only while it is open. */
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
    : phone && show === "due"
      ? day.due.filter((a) => a !== day.next)
      : day[show];
  const pages = usePages(listed, PAGE_ROWS, `${date}|${show}|${chosen}|${words}`);
  const selected =
    day.all.find((a) => a.appointmentId === params.get("visit")) ??
    (isToday && !words && (show === "due" || show === "all") ? day.next : undefined) ??
    listed[0];

  const chosenName = chosen ? doctor(data?.clinicians.find((c) => c.clinicianProfileId === chosen)) : null;
  const queue = runsQueue(data?.types ?? [], me.clinicId);
  const onAnswer = (visit: (typeof theirs)[number]) => (came: boolean) => void record(visit, came ? "arrive" : "no-show");
  /** The one on the strong card. A phone has only the next arrival there, and nothing while it is asked who came. */
  const front = !phone ? selected : isToday && !words && show !== "check" ? day.next : undefined;
  const group = front && groupOf(front);
  const actable = (isToday && group === "due") || group === "check";
  const what = () => {
    if (!front) return "";
    const time = clock.time(front.startAt);
    const late = isToday && front === day.next ? minutesLate(front) : 0;
    if (group === "check") return t("open.unrecorded", { time });
    if (late) return t("open.nextLate", { count: late, time });
    return t("open.at", {
      what: front === day.next && isToday ? t("open.next") : (standing(front, isToday)?.text ?? t("standing.due")),
      time,
    });
  };
  const unsettled = isToday && !words && (
    <Unsettled
      payments={payments}
      arrivals={show === "check" ? 0 : day.check.length}
      onArrivals={() => go({ show: "check", visit: null })}
    />
  );
  const counts = !words && (!phone || show === "all") && <DayCounts counts={countDay(theirs)} ahead={date > today()} />;
  return (
    <div className="desk fd">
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
          {phone && unsettled}
          {front && (
            <aside className="desk-open" aria-label={t("open.label")}>
              <NowCard key={front.appointmentId} visit={front} name={named(front)} what={what()} date={date} calm={!actable}>
                {isToday && group === "due" && (
                  <MainAction text={t("arrived")} busy={busy !== null} onPress={() => void record(front, "arrive")} />
                )}
                {group === "check" && <CameOrNot busy={busy !== null} onAnswer={onAnswer(front)} />}
              </NowCard>
              {!phone && <Facts visit={front} lng={lng} />}
            </aside>
          )}
          <section className="desk-list" aria-label={t("list")}>
            {!phone && unsettled}
            {!words && (
              <div className="day-parts">
                {isToday && (
                  <Tabs
                    label={t("filters")}
                    options={(show === "check" ? SHOWS : TABS).map((id) => ({ id, label: t(`show.${id}`), count: day[id].length }))}
                    value={show}
                    onChange={(id) => go({ show: id === "due" ? null : id, visit: null })}
                  />
                )}
                {counts}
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
                  {pages.shown.map((visit) => {
                    const { clinician, type } = joinDirectory(data, visit);
                    const withWhom = visit.sessionId ? t("place", { place: visit.position ?? "" }) : clinician && doctor(clinician);
                    return (
                      <VisitRow
                        key={visit.appointmentId}
                        visit={visit}
                        name={named(visit)}
                        // One doctor's day names them once, over the list.
                        detail={chosen ? [type?.name] : [withWhom, type?.name]}
                        // Where both answers stand on the card, they ask the question.
                        standing={phone && groupOf(visit) === "check" ? null : standing(visit, isToday)}
                        on={!phone && visit === selected}
                        busy={busy}
                        onOpen={() =>
                          phone ? navigate(`/console/visits/${visit.appointmentId}?date=${date}`) : go({ visit: visit.appointmentId })
                        }
                        act={
                          isToday && groupOf(visit) === "due"
                            ? {
                                text: t("arrived"),
                                named: t("arrivedNamed", { name: named(visit) }),
                                run: () => void record(visit, "arrive"),
                              }
                            : undefined
                        }
                        onAnswer={phone && groupOf(visit) === "check" ? onAnswer(visit) : undefined}
                      />
                    );
                  })}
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
            ) : show === "due" && front ? (
              <p className="day-rest">{t("empty.rest", { name: named(front) })}</p>
            ) : (
              <NothingIn show={show} check={day.check.length} onCheck={() => go({ show: "check", visit: null })} />
            )}
          </section>
        </div>
      )}

      <Snackbar message={said} onDone={hush} />
    </div>
  );
}

/**
 * What is left to settle, in one line: payments nobody answered for
 * (Payments.tsx) and visits that ended with no arrival recorded. With one of
 * the two it leads there; with both it asks which.
 */
function Unsettled({ payments, arrivals, onArrivals }: { payments: number; arrivals: number; onArrivals: () => void }) {
  const { t } = useTranslation("desk");
  const navigate = useNavigate();
  if (!payments && !arrivals) return null;
  const said = { payments: t("settle.payments", { count: payments }), arrivals: t("settle.arrivals", { count: arrivals }) };
  const words = !payments
    ? t("settle.line", { what: said.arrivals })
    : !arrivals
      ? t("settle.line", { what: said.payments })
      : t("settle.both", said);
  const face = (
    <>
      <Alert size={20} />
      <span>{words}</span>
      <ChevronRight size={18} />
    </>
  );
  if (payments && arrivals)
    return (
      <RowActions
        label={words}
        title={words}
        face={face}
        look="settle"
        actions={[
          { key: "arrivals", label: t("ask", { count: arrivals }), icon: Clock, pick: onArrivals },
          { key: "payments", label: t("paymentsWaiting", { count: payments }), icon: Wallet, pick: () => navigate("/console/payments") },
        ]}
      />
    );
  return payments ? (
    <Link className="settle" to="/console/payments">
      {face}
    </Link>
  ) : (
    <RippleButton className="settle" onClick={onArrivals}>
      {face}
    </RippleButton>
  );
}

/** The day in numbers: how many are booked, and of the rest those there are any of. */
function DayCounts({ counts, ahead }: { counts: ReturnType<typeof countDay>; ahead: boolean }) {
  const { t } = useTranslation("desk");
  // Nobody has come to, or missed, a day that is still ahead.
  const rest = ahead ? [] : (["arrived", "waiting", "missed"] as const).filter((id) => counts[id] > 0);
  return (
    <ul className="day-counts" aria-label={t("sum.label")}>
      {(["booked", ...rest] as const).map((id) => (
        <li key={id}>{t(`sum.${id}`, { count: counts[id] })}</li>
      ))}
    </ul>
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
