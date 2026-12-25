/**
 * A doctor's day: one patient at a time, and who comes after.
 *
 * It works like a player: what is on now is large, with the one button that
 * moves it on (Start, then Complete), and what follows is a list beside it, or
 * under it on a phone. The rule for who "now" is lives in doctorView.ts.
 *
 * A general practitioner is given patients by the queue, not a timetable, so
 * between patients the page leads to the queue instead of to an empty list.
 *
 * The patient's answers stay closed until asked for: the screen may be in
 * sight of others, and each reading is recorded.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import type { Me } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { EmptyState } from "../components/EmptyState";
import { Calendar, Check, ChevronRight, Clock, ListOrdered, Lock, Plus, Pulse, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { useTier } from "../layout/fit";
import type { Appointment } from "../patient/data";
import { dayLong, dayShort } from "../patient/homeText";
import { CameOrNot, Days, Facts, MainAction, Statement, useDay, useStanding, VisitCard } from "./dayParts";
import { clinicianBooks, joinDirectory, noonOf, shiftDate, today, useStaffData } from "./data";
import { groupOf, minutesLate } from "./deskView";
import { doctorDay } from "./doctorView";
import { runsQueue } from "./Queue";
import { Snackbar } from "./Snackbar";
import { PatientAnswers } from "./VisitPage";

type Show = "see" | "seen" | "check" | "all";
const TABS = ["see", "seen", "all"] as const;

export function DoctorDay({ me }: { me: Me }) {
  const { t, i18n } = useTranslation(["doctor", "desk"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state: directory } = useStaffData();
  const navigate = useNavigate();
  const phone = useTier() === "mobile";
  const data = directory.status === "ready" ? directory.data : undefined;
  const { params, go, date, isToday, toDay, state, reload, visits, named, record, busy, failed, said, hush } = useDay("CLINICIAN", me);
  const standing = useStanding({ ARRIVED: t("ready"), IN_CONSULTATION: t("withYou"), COMPLETED: t("seen"), AWAITING_FEEDBACK: t("seen") });

  const day = doctorDay(visits);
  const queue = runsQueue(data?.types ?? [], me.clinicId);
  const books = clinicianBooks(data?.types ?? [], me.clinicId);
  const now = isToday ? day.now : undefined;

  const asked = params.get("show") as Show | null;
  // With nobody left to see, the list opens on who was seen: two empty places would say one thing twice.
  const first: Show = day.see.length || !day.seen.length ? "see" : "seen";
  const show: Show = !isToday ? "all" : asked === "see" || asked === "seen" || asked === "check" || asked === "all" ? asked : first;
  const chosen = phone ? undefined : day.all.find((a) => a.appointmentId === params.get("visit"));
  const open = chosen ?? now?.visit ?? (phone || isToday ? undefined : day.all[0]);
  // On a phone the patient of the moment is the card on top, so "To see" lists the others.
  const lists = { ...day, see: phone ? day.see.filter((v) => v !== now?.visit) : day.see };
  const listed = lists[show];
  const pages = usePages(listed, PAGE_ROWS, `${date}|${show}`);

  const typeOf = (visit: Appointment) => joinDirectory(data, visit).type;
  const answer = (visit: Appointment) => (came: boolean) => void record(visit, came ? "arrive" : "no-show");

  function tagOf(visit: Appointment): string {
    if (visit === now?.visit) {
      const late = now.stage === "next" ? minutesLate(visit) : 0;
      return late ? t("now.nextLate", { count: late }) : t(`now.${now.stage}`);
    }
    return standing(visit, isToday)?.text ?? t("desk:standing.due");
  }

  const statement = open && (
    <Statement key={open.appointmentId} visit={open} name={named(open)} tag={tagOf(open)} date={date} own>
      {open.state === "IN_CONSULTATION" && (
        <MainAction text={t("act.complete")} busy={busy !== null} onPress={() => void record(open, "complete")} />
      )}
      {open.state === "ARRIVED" && !open.sessionId && (
        <MainAction text={t("act.start")} busy={busy !== null} onPress={() => void record(open, "start")} />
      )}
      {isToday && groupOf(open) === "due" && (
        <MainAction text={t("act.here")} busy={busy !== null} onPress={() => void record(open, "arrive")} />
      )}
      {groupOf(open) === "check" && <CameOrNot busy={busy !== null} onAnswer={answer(open)} />}
    </Statement>
  );
  // Nobody is with the doctor and the queue decides who is next.
  const callNext = queue && isToday && !now && (
    <section className="care-next desk-next" aria-label={t("call.title")}>
      <p className="care-eyebrow">{t("call.tag").toUpperCase()}</p>
      <h2>{t("call.title")}</h2>
      <p className="care-where">{t("call.body")}</p>
      <div className="care-actions">
        <Link className="care-action care-action-main" to="/console/queue">
          <ListOrdered size={19} />
          <b>{t("call.open")}</b>
        </Link>
      </div>
    </section>
  );

  const heading = <h1>{isToday ? t("desk:day.today", { day: dayShort(noonOf(date), lng) }) : dayShort(noonOf(date), lng)}</h1>;
  const tools = (
    <>
      {!isToday && (
        <RippleButton className="desk-today" onClick={() => toDay(null)}>
          {t("desk:day.back")}
        </RippleButton>
      )}
      <DatePickerMenu value={date} label={t("desk:day.pick")} buttonClass="icon-button" align="end" onChange={toDay} />
      <Link className="desk-week" to={`/console/week?date=${date}`}>
        {t("desk:week")}
      </Link>
    </>
  );
  const book = books && (
    <Link className="desk-book" to="/console/book" aria-label={t("desk:book")}>
      <Plus size={18} />
      {phone ? t("desk:bookShort") : t("desk:book")}
    </Link>
  );

  return (
    <div className="desk doctor">
      {phone ? (
        <>
          <header className="care-bar">
            <span className="care-logo" aria-hidden="true">
              <Pulse size={20} />
            </span>
            <span className="care-wordmark">ATRIA</span>
            {book}
          </header>
          <div className="desk-head">
            {heading}
            {tools}
          </div>
        </>
      ) : (
        <header className="desk-bar">
          {heading}
          {tools}
          <span className="desk-gap" />
          {book}
        </header>
      )}
      <Days date={date} lng={lng} swipe={phone} onPick={toDay} />

      {failed && <Notice tone="error">{failed}</Notice>}

      {state.status === "loading" ? (
        <LoadingPane label={t("desk:loading")} />
      ) : state.status === "failed" ? (
        <EmptyState icon={Calendar} title={t("desk:broken.title")} body={t("desk:broken.body")}>
          <button type="button" className="account-change" onClick={() => reload()}>
            {t("desk:tryAgain")}
          </button>
        </EmptyState>
      ) : !day.all.length && !callNext ? (
        <EmptyState
          icon={Calendar}
          title={isToday ? t("none.today") : t("none.day", { day: dayLong(noonOf(date), lng) })}
          body={queue ? t("none.queueBody") : t("none.body")}
        >
          {!queue && (
            <span className="desk-empty-acts">
              {books && (
                <Link className="account-change" to="/console/book">
                  {t("desk:book")}
                </Link>
              )}
              <Link className="account-change" to="/console/availability">
                {t("none.hours")}
              </Link>
            </span>
          )}
        </EmptyState>
      ) : (
        <div className="desk-cols">
          <div className="doctor-now">
            {statement || callNext || (isToday && <Finished check={day.check.length} onTomorrow={() => toDay(shiftDate(today(), 1))} />)}
            {open && typeOf(open)?.intakeFormId && <Answers key={`answers-${open.appointmentId}`} appointmentId={open.appointmentId} />}
            {open && !phone && <Facts visit={open} lng={lng} />}
          </div>

          <section className="desk-list" aria-label={t("list")}>
            {isToday && day.check.length > 0 && (
              <RippleButton
                className={`desk-ask${show === "check" ? " desk-ask-on" : ""}`}
                aria-pressed={show === "check"}
                onClick={() => go({ show: show === "check" ? null : "check", visit: null })}
              >
                <Clock size={20} />
                <span>
                  <b>{t("desk:show.check")}</b>
                  {t("desk:ask", { count: day.check.length })}
                </span>
                <ChevronRight size={18} />
              </RippleButton>
            )}
            {isToday && (
              <div className="desk-tabs" role="group" aria-label={t("desk:filters")}>
                {TABS.map((id) => (
                  <RippleButton
                    key={id}
                    className={`desk-tab${show === id ? " desk-tab-on" : ""}`}
                    aria-pressed={show === id}
                    onClick={() => go({ show: id, visit: null })}
                  >
                    {t(`show.${id}`)} <span className="desk-count">{lists[id].length}</span>
                  </RippleButton>
                ))}
              </div>
            )}
            {listed.length > 0 ? (
              <>
                <ul className="desk-cards" aria-label={t("list")}>
                  {pages.shown.map((visit) => (
                    <VisitCard
                      key={visit.appointmentId}
                      visit={visit}
                      name={named(visit)}
                      detail={[
                        visit.sessionId ? t("desk:place", { place: visit.position ?? "" }) : null,
                        typeOf(visit)?.name ?? t("visit"),
                      ]}
                      standing={standing(visit, isToday)}
                      on={!phone && visit === open}
                      busy={busy}
                      onOpen={() =>
                        phone ? navigate(`/console/visits/${visit.appointmentId}?date=${date}`) : go({ visit: visit.appointmentId })
                      }
                      onAnswer={groupOf(visit) === "check" ? answer(visit) : undefined}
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
            ) : (
              <EmptyState
                icon={show === "seen" ? Check : Users}
                title={t(show === "see" && now ? "empty.last" : `empty.${show}`)}
                body={t(show === "see" && queue ? "empty.queueBody" : show === "see" && now ? "empty.lastBody" : `empty.${show}Body`)}
              />
            )}
          </section>
        </div>
      )}
      <Snackbar message={said} onDone={hush} />
    </div>
  );
}

/** Nobody is left to see: said plainly, with what is still open and where to look next. */
function Finished({ check, onTomorrow }: { check: number; onTomorrow: () => void }) {
  const { t } = useTranslation("doctor");
  return (
    <EmptyState icon={Check} title={t("done.title")} body={check ? t("done.check", { count: check }) : t("done.body")}>
      <button type="button" className="account-change" onClick={onTomorrow}>
        {t("done.tomorrow")}
      </button>
    </EmptyState>
  );
}

/** What the patient answered before the visit, read only when the doctor opens it. */
function Answers({ appointmentId }: { appointmentId: string }) {
  const { t } = useTranslation("doctor");
  const [open, setOpen] = useState(false);
  return (
    <section className={`doctor-answers${open ? " doctor-answers-open" : ""}`} aria-label={t("answers.title")}>
      <RippleButton className="doctor-answers-head" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
        <Lock size={19} />
        <span>
          <b>{t("answers.title")}</b>
          {t("answers.who")}
        </span>
        <span className="doctor-answers-do">{t(open ? "answers.hide" : "answers.show")}</span>
      </RippleButton>
      {open && (
        <div className="doctor-answers-body">
          <PatientAnswers appointmentId={appointmentId} />
        </div>
      )}
    </section>
  );
}
