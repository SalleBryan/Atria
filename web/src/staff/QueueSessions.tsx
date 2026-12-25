/**
 * What is published for the fortnight, a card for each session under its day:
 * its hours, its doctors, how full it is and the pace it kept. A unit manager
 * publishes and closes them here, and sets the unit's queue rules.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Calendar, ChevronRight, Sliders } from "../components/icons";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { noonOf } from "./data";
import { CloseSheet, DoctorsSheet } from "./QueueSheets";
import { byDay, perHour, type Session } from "./queueView";

const TONE: Record<Session["status"], string> = { OPEN: "booked", RUNNING: "confirmed", CLOSED: "neutral" };

export function QueueSessions({
  sessions,
  closes,
  staffs,
  onDone,
  onPublish,
  onRules,
}: {
  sessions: Session[];
  closes: boolean;
  /** May say how many doctors a session has. */
  staffs: boolean;
  onDone: (message: string) => void;
  onPublish?: () => void;
  onRules?: () => void;
}) {
  const { t, i18n } = useTranslation("queue");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const [closing, setClosing] = useState<Session | null>(null);
  const [staffing, setStaffing] = useState<Session | null>(null);
  const pages = usePages(sessions, PAGE_ROWS, "sessions");
  const today = clock.isoDate(new Date());
  const rules = onRules && (
    <RippleButton className="qd-rules-open" onClick={onRules}>
      <Sliders size={20} />
      <span>
        <b>{t("rules.unit")}</b>
        {t("rules.unitBody")}
      </span>
      <ChevronRight size={18} />
    </RippleButton>
  );

  return (
    <section className="qd-sessions" aria-label={t("sessions.tab")}>
      {rules}
      {!sessions.length ? (
        <EmptyState icon={Calendar} title={t("sessions.none")} body={t(onPublish ? "none.publish" : "none.wait")}>
          {onPublish && (
            <button type="button" className="account-change" onClick={onPublish}>
              {t("publish.open")}
            </button>
          )}
        </EmptyState>
      ) : (
        byDay(pages.shown).map(([day, list]) => (
          <section key={day}>
            <h2>{day === today ? t("sessions.today", { day: dayShort(noonOf(day), lng) }) : dayShort(noonOf(day), lng)}</h2>
            <ul>
              {list.map((s) => (
                <li key={s.sessionId} className="desk-card qd-session">
                  <span className="qd-session-head">
                    <b>{t(`part.${s.partOfDay}`)}</b>
                    <span>{t("sessions.hours", { from: s.startTime, to: s.endTime })}</span>
                    <span className={`desk-standing desk-standing-${TONE[s.status]}`}>{t(`sessions.${s.status}`)}</span>
                  </span>
                  <span className="qd-session-line">
                    {staffs && s.status !== "CLOSED" ? (
                      <RippleButton
                        className="qd-doctors"
                        aria-label={t("doctors.named", {
                          count: s.rosteredClinicianCount,
                          part: t(`part.${s.partOfDay}`),
                          day: dayShort(noonOf(s.sessionDate), lng),
                        })}
                        onClick={() => setStaffing(s)}
                      >
                        {t("sessions.doctors", { count: s.rosteredClinicianCount })}
                        <ChevronRight size={16} />
                      </RippleButton>
                    ) : (
                      <span>{t("sessions.doctors", { count: s.rosteredClinicianCount })}</span>
                    )}
                    <b>{t("sessions.taken", { taken: s.taken, count: s.capacity })}</b>
                  </span>
                  <span className="unit-load" aria-hidden="true">
                    <span
                      className={s.taken >= s.capacity ? "unit-load-full" : undefined}
                      style={{ width: `${s.capacity ? Math.min(100, (s.taken / s.capacity) * 100) : 0}%` }}
                    />
                  </span>
                  <span className="qd-session-line">
                    <span>
                      {s.actualThroughputPerHour
                        ? t("sessions.achieved", { pace: perHour(s.actualThroughputPerHour), plan: perHour(s.expectedThroughputPerHour) })
                        : t("sessions.planned", { plan: perHour(s.expectedThroughputPerHour) })}
                    </span>
                    {closes && s.status !== "CLOSED" && (
                      <RippleButton
                        className="people-pill"
                        aria-label={t("sessions.closeNamed", { part: t(`part.${s.partOfDay}`), day: dayShort(noonOf(s.sessionDate), lng) })}
                        onClick={() => setClosing(s)}
                      >
                        {t("sessions.close")}
                      </RippleButton>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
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
      {staffing && (
        <DoctorsSheet
          session={staffing}
          onClose={() => setStaffing(null)}
          onDone={(message) => {
            setStaffing(null);
            onDone(message);
          }}
        />
      )}
      {closing && (
        <CloseSheet
          session={closing}
          name={`${t(`part.${closing.partOfDay}`)}, ${dayShort(noonOf(closing.sessionDate), lng)}`}
          onClose={() => setClosing(null)}
          onDone={(message) => {
            setClosing(null);
            onDone(message);
          }}
        />
      )}
    </section>
  );
}
