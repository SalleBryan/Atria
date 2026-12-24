/**
 * Messages: what went out, and what became of it (FR-MSG-05, FR-MSG-06).
 *
 * One day at a time, failed messages first, each on its own card with the
 * number on file now, so the desk can phone those a reminder did not reach.
 * The front desk and a unit's manager read their own unit's. An administrator
 * reads every unit's or picks one, and has two more views: how reliably
 * messages arrive (MessageFigures.tsx), and the month's usage (UsageStatement.tsx).
 *
 * On a wide screen the day's statement and its charts stand beside the list;
 * on a phone or a tablet the charts are the last tab.
 */

import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";

import { useSession } from "../auth/session";
import { RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Building, Mail, Phone } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { SelectMenu } from "../components/Pickers";
import { useTier } from "../layout/fit";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { reasonOf } from "../utils/messageReason";
import { isDate, noonOf, roleOf, shiftDate, today, useStaffData } from "./data";
import { WavyShare } from "./HospitalCharts";
import { Bars, Broken, PageHead, Said, Stepper, useAddress, Views } from "./logParts";
import { Outcomes, useParts } from "./messageCharts";
import { DeliveryFigures } from "./MessageFigures";
import { countsOf, kindsOf, type LoggedMessage, type MessageState, STATES, verdictOf } from "./messageView";
import { UsageStatement } from "./UsageStatement";
import { useLive } from "./useLive";

interface UnitLog {
  clinicName: string | null;
  day: string;
  messages: LoggedMessage[];
}

const VIEWS = ["log", "delivery", "usage"] as const;
type View = (typeof VIEWS)[number];
type Show = "all" | MessageState | "charts";
/** The unit picker's first choice, and the channel picker's. */
const EVERY = "all";

const TONE: Record<MessageState, string> = { FAILED: "cancelled", DELIVERED: "confirmed", SENT: "booked", CANCELLED: "neutral" };

export function Messages() {
  const { t } = useTranslation("messages");
  const { state } = useSession();
  const { params, go } = useAddress();
  if (state.status !== "signed-in") return null;
  const role = roleOf(state.me);
  if (role !== "TENANT_ADMIN" && role !== "CLINIC_MANAGER" && role !== "RECEPTIONIST") return <Navigate to="/console" replace />;
  const admin = role === "TENANT_ADMIN";
  const view: View = (admin && VIEWS.find((id) => id === params.get("view"))) || "log";
  const views = admin && (
    <Views
      label={t("views")}
      options={VIEWS.map((id) => ({ id, label: t(`view.${id}`) }))}
      value={view}
      onChange={(id) => go({ view: id === "log" ? null : id, show: null })}
    />
  );
  return (
    <div className={`desk unit log${admin ? " hospital" : ""}`}>
      {view === "delivery" ? (
        <DeliveryFigures views={views} />
      ) : view === "usage" ? (
        <UsageStatement views={views} />
      ) : (
        <DayLog admin={admin} own={state.me.clinicId ?? ""} views={views} />
      )}
    </div>
  );
}

function DayLog({ admin, own, views }: { admin: boolean; own: string; views: ReactNode }) {
  const { t, i18n } = useTranslation(["messages", "desk"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const wide = useTier() === "desktop";
  const { state: directory } = useStaffData();
  const { params, go } = useAddress();
  const clinics = directory.status === "ready" ? directory.data.clinics : [];
  const now = today();

  const asked = params.get("date");
  const day = isDate(asked) && asked < now ? asked : now;
  const toDay = (to: string) => go({ date: to >= now ? null : to, show: null });
  // A unit that is not there, from an old link, reads as every unit.
  const picked = params.get("clinic");
  const unit = !admin ? own : picked && (directory.status !== "ready" || clinics.some((c) => c.clinicId === picked)) ? picked : EVERY;
  const { live, again } = useLive<UnitLog>(
    unit === EVERY ? `/messages?day=${day}` : unit ? `/clinics/${encodeURIComponent(unit)}/messages?day=${day}` : null,
  );

  const everything = live.status === "ready" ? live.data.messages : [];
  const by = params.get("channel");
  const channel = by === "SMS" || by === "EMAIL" ? by : null;
  const listed = everything.filter((m) => !channel || m.channel === channel);
  const counts = countsOf(listed);
  const tabs: Show[] = ["all", ...STATES.filter((id) => id !== "CANCELLED" || counts[id] > 0), ...(wide ? [] : (["charts"] as const))];
  const show = tabs.find((id) => id === params.get("show")) ?? "all";
  const chosen = show === "all" || show === "charts" ? listed : listed.filter((m) => m.deliveryState === show);
  const pages = usePages(chosen, PAGE_ROWS, `${unit}|${day}|${show}|${channel}`);

  const isToday = day === now;
  const when = isToday ? t("today") : dayShort(noonOf(day), lng);
  const name =
    unit === EVERY
      ? t("every")
      : (clinics.find((c) => c.clinicId === unit)?.name ?? (live.status === "ready" ? live.data.clinicName : null));
  const verdict = verdictOf(counts);
  const sent = counts.DELIVERED + counts.SENT + counts.FAILED;
  const parts = useParts();

  const statement = (
    <Said over={[name, when].filter(Boolean).join(", ")} title={t(`day.${verdict}`, { count: counts.FAILED })}>
      {counts.DELIVERED > 0 && <WavyShare share={counts.DELIVERED / sent} label={t("day.share")} />}
      <p className="care-who">
        {sent ? t("day.sent", { count: sent }) : t("day.held", { count: counts.CANCELLED })}
        {counts.DELIVERED > 0 && `, ${t("day.arrivedOf", { count: counts.DELIVERED })}`}
      </p>
      <p className="care-where">{t(`day.${verdict}Body`)}</p>
    </Said>
  );
  const charts = (
    <>
      <Outcomes counts={counts} title={t("chart.day")} />
      <Bars
        title={t("chart.kinds")}
        note={t("chart.kindsNote")}
        rows={kindsOf(listed).map((k) => ({ id: k.id, label: t(`kind.${k.id}`, { defaultValue: k.id }), parts: parts(k.counts) }))}
      />
    </>
  );

  return (
    <>
      <PageHead
        title={t("title")}
        views={views}
        corner={
          admin &&
          clinics.length > 0 && (
            <SelectMenu
              className="log-pick"
              label={t("unit")}
              value={unit}
              width={300}
              options={[{ id: EVERY, label: t("every") }, ...clinics.map((c) => ({ id: c.clinicId, label: c.name }))]}
              onChange={(id) => go({ clinic: id === EVERY ? null : id, show: null })}
            />
          )
        }
        step={
          <Stepper
            value={day}
            last={now}
            text={when}
            words={{ back: t("step.back"), next: t("step.next"), pick: t("step.pick") }}
            onBack={() => toDay(shiftDate(day, -1))}
            onNext={() => toDay(shiftDate(day, 1))}
            onPick={toDay}
          />
        }
      />
      {!unit ? (
        <EmptyState icon={Building} title={t("noUnit.title")} body={t("noUnit.body")} />
      ) : live.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : live.status === "failed" ? (
        <Broken icon={Mail} title={t("broken")} again={again} />
      ) : !everything.length ? (
        admin && directory.status === "ready" && !clinics.length ? (
          <EmptyState
            icon={Mail}
            title={t("fresh.title")}
            body={t("fresh.body")}
            points={[
              { icon: Mail, text: t("fresh.log") },
              { icon: Phone, text: t("fresh.phone") },
            ]}
          >
            <Link className="account-change" to="/console/settings">
              {t("fresh.do")}
            </Link>
          </EmptyState>
        ) : (
          <EmptyState icon={Mail} title={t(isToday ? "none.today" : "none.day", { day: when })} body={t("none.body")}>
            <button type="button" className="account-change" onClick={() => toDay(isToday ? shiftDate(day, -1) : now)}>
              {t(isToday ? "none.before" : "none.now")}
            </button>
          </EmptyState>
        )
      ) : (
        <div className="log-cols">
          <aside className="log-aside" aria-label={t("summary")}>
            {listed.length > 0 && statement}
            {wide && listed.length > 0 && charts}
          </aside>
          <section className="log-main" aria-label={t("list")}>
            <div className="desk-tabs log-tabs" role="group" aria-label={t("desk:filters")}>
              {tabs.map((id) => (
                <RippleButton
                  key={id}
                  className={`desk-tab${show === id ? " desk-tab-on" : ""}`}
                  aria-pressed={show === id}
                  onClick={() => go({ show: id === "all" ? null : id })}
                >
                  {t(id === "all" || id === "charts" ? `show.${id}` : `state.${id}`)}
                  {id !== "charts" && <span className="desk-count">{id === "all" ? listed.length : counts[id]}</span>}
                </RippleButton>
              ))}
              <SelectMenu
                className="log-pick"
                label={t("channel.label")}
                value={channel ?? EVERY}
                width={220}
                options={[
                  { id: EVERY, label: t("channel.every") },
                  { id: "SMS", label: t("channel.SMS") },
                  { id: "EMAIL", label: t("channel.EMAIL") },
                ]}
                onChange={(id) => go({ channel: id === EVERY ? null : id })}
              />
            </div>
            {show === "charts" && listed.length > 0 ? (
              <div className="log-charts">{charts}</div>
            ) : chosen.length ? (
              <>
                <ul className="desk-cards" aria-label={t("list")}>
                  {pages.shown.map((m) => (
                    <MessageCard key={m.messageLogId} message={m} unit={unit === EVERY} />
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
                icon={Mail}
                title={t(show === "FAILED" ? "noMatch.failed" : "noMatch.title")}
                body={t(show === "FAILED" ? "noMatch.failedBody" : "noMatch.body")}
              >
                <button type="button" className="account-change" onClick={() => go({ show: null, channel: null })}>
                  {t("noMatch.do")}
                </button>
              </EmptyState>
            )}
          </section>
        </div>
      )}
    </>
  );
}

/** One message: who it was for, what it said, and what became of it. The number and the visit are a press away. */
function MessageCard({ message: m, unit }: { message: LoggedMessage; unit: boolean }) {
  const { t, i18n } = useTranslation(["messages", "desk"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const failed = m.deliveryState === "FAILED";
  const name = m.person.name ?? t("unknown");
  const reason = reasonOf(m.failureReason, m.channel);
  const why =
    m.feedback === "BOUNCE"
      ? t("why.bounce")
      : m.feedback === "COMPLAINT"
        ? t("why.complaint")
        : m.deliveryState === "DELIVERED" || !reason
          ? null
          : reason.id === "moved"
            ? t("why.moved", { state: t(`desk:state.${reason.state}`, { defaultValue: reason.state.toLowerCase().replace(/_/g, " ") }) })
            : t(`why.${reason.id}`, { context: m.channel });
  return (
    <li className={`desk-card log-message${failed ? " log-message-failed" : ""}`}>
      <span className="desk-card-when">
        <b>{clock.time(m.settledAt)}</b>
        <span>{t(`channel.${m.channel}`)}</span>
      </span>
      <span className="desk-card-name">{name}</span>
      <span className={`desk-standing desk-standing-${TONE[m.deliveryState]}`}>{t(`state.${m.deliveryState}`)}</span>
      <span className="desk-card-what">
        <span>{t(`kind.${m.kind}`, { defaultValue: m.kind })}</span>
        {unit && m.clinicName && <span>{m.clinicName}</span>}
      </span>
      {why &&
        (m.failureReason ? (
          <details className="log-why">
            <summary>{why}</summary>
            <p>{t("why.said", { words: m.failureReason })}</p>
          </details>
        ) : (
          <p className="log-why">{why}</p>
        ))}
      <span className="log-acts">
        {m.person.phoneE164 ? (
          <a
            className={`log-act${failed ? " log-act-main" : ""}`}
            href={`tel:${m.person.phoneE164}`}
            aria-label={t("callNamed", { name, number: m.person.phoneE164 })}
          >
            <Phone size={17} />
            {failed ? t("call", { number: m.person.phoneE164 }) : m.person.phoneE164}
          </a>
        ) : (
          <span className="log-nophone">{t("noPhone")}</span>
        )}
        {m.visit?.startAt ? (
          <Link className="log-act" to={`/console/visits/${encodeURIComponent(m.appointmentId)}`} aria-label={t("visitNamed", { name })}>
            {t("visit", { day: dayShort(m.visit.startAt, lng), time: clock.time(m.visit.startAt) })}
          </Link>
        ) : (
          <span className="log-nophone">{t("noVisit")}</span>
        )}
      </span>
    </li>
  );
}
