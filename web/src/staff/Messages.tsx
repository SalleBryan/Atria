/**
 * Messages: what went out, and what became of it (FR-MSG-05, FR-MSG-06).
 *
 * One day at a time, failed messages first, each on its own card with the
 * number on file now, so the desk can phone those a reminder did not reach.
 * The front desk and a unit's manager read their own unit's. An administrator
 * reads every unit's or picks one, and has two more pages from here: how reliably
 * messages arrive (MessageFigures.tsx), and the month's usage (UsageStatement.tsx).
 *
 * The day is one line over the list. On a wide screen its charts stand beside
 * the list; on a phone or a tablet they are the last tab.
 */

import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate } from "react-router-dom";

import { useSession } from "../auth/session";
import { EmptyState } from "../components/EmptyState";
import { Building, Calendar, Chart, Mail, Phone } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { PageTop } from "../components/PageTop";
import { RowActions } from "../components/RowActions";
import { Tabs } from "../components/Tabs";
import { useTier } from "../layout/fit";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { reasonOf } from "../utils/messageReason";
import { isDate, noonOf, roleOf, shiftDate, today, useStaffData } from "./data";
import { Bars, Broken, Parts, Pick, PickDay, Shown, Steps, useAddress } from "./logParts";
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

/** The colour of what became of it; one that is only on its way has none. */
const TONE: Partial<Record<MessageState, string>> = { FAILED: "said-bad", DELIVERED: "said-good" };

export function Messages() {
  const { state } = useSession();
  const { params } = useAddress();
  if (state.status !== "signed-in") return null;
  const role = roleOf(state.me);
  if (role !== "TENANT_ADMIN" && role !== "CLINIC_MANAGER" && role !== "RECEPTIONIST") return <Navigate to="/console" replace />;
  const admin = role === "TENANT_ADMIN";
  const view: View = (admin && VIEWS.find((id) => id === params.get("view"))) || "log";
  return (
    <div className={`desk unit log${admin ? " hospital" : ""}`}>
      {view === "delivery" ? (
        <DeliveryFigures />
      ) : view === "usage" ? (
        <UsageStatement />
      ) : (
        <DayLog admin={admin} own={state.me.clinicId ?? ""} />
      )}
    </div>
  );
}

function DayLog({ admin, own }: { admin: boolean; own: string }) {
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

  const line =
    verdict === "failed" ? (
      <strong className="said-bad">{t("day.failed", { count: sent, failed: counts.FAILED })}</strong>
    ) : verdict === "none" ? (
      t("day.held", { count: counts.CANCELLED })
    ) : (
      <>
        <strong className={verdict === "arrived" ? "said-good" : undefined}>{t(`day.${verdict}`)}</strong>
        {`, ${t("day.sent", { count: sent })}`}
      </>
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
      <PageTop
        title={t("title")}
        wide
        under={
          <Shown
            icon={Mail}
            words={[when, admin && (unit === EVERY ? t("every").toLowerCase() : name), channel && t(`channel.${channel}`)]
              .filter(Boolean)
              .join(", ")}
          >
            <PickDay value={day} last={now} text={when} label={`${t("step.pick")}: ${when}`} onPick={toDay} />
            {admin && clinics.length > 0 && (
              <Pick
                label={t("unit")}
                value={unit}
                width={300}
                options={[{ id: EVERY, label: t("every") }, ...clinics.map((c) => ({ id: c.clinicId, label: c.name }))]}
                onChange={(id) => go({ clinic: id === EVERY ? null : id, show: null })}
              />
            )}
            <Pick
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
          </Shown>
        }
        tools={
          <>
            {admin && <OtherFigures />}
            <Steps back={t("step.back")} next={t("step.next")} atEnd={day >= now} onStep={(by) => toDay(shiftDate(day, by))} />
          </>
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
          {wide && listed.length > 0 && (
            <aside className="log-aside" aria-label={t("summary")}>
              {charts}
            </aside>
          )}
          <section className="log-main" aria-label={t("list")}>
            {listed.length > 0 && (
              <Parts line={line}>
                <Tabs
                  label={t("desk:filters")}
                  options={tabs.map((id) =>
                    id === "charts"
                      ? { id, label: t("show.charts") }
                      : { id, label: t(id === "all" ? "show.all" : `state.${id}`), count: id === "all" ? listed.length : counts[id] },
                  )}
                  value={show}
                  onChange={(id) => go({ show: id === "all" ? null : id })}
                />
              </Parts>
            )}
            {show === "charts" && listed.length > 0 ? (
              <div className="log-charts">{charts}</div>
            ) : chosen.length ? (
              <>
                <ul className="desk-cards" aria-label={t("list")}>
                  {pages.shown.map((m, i) => (
                    <MessageCard key={m.messageLogId} message={m} unit={unit === EVERY} next={pages.page === 0 && i === 0} />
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

/** An administrator's two other pages about messages: words where there is room, and one menu on a phone. */
function OtherFigures() {
  const { t } = useTranslation("messages");
  const navigate = useNavigate();
  const phone = useTier() === "mobile";
  const pages = [
    { id: "delivery", to: "/console/messages?view=delivery", icon: Chart },
    { id: "usage", to: "/console/messages?view=usage", icon: Mail },
  ] as const;
  if (phone)
    return (
      <RowActions
        label={t("figures")}
        title={t("figures")}
        look="top-button"
        icon={Chart}
        actions={pages.map(({ id, to, icon }) => ({ key: id, label: t(`more.${id}`), icon, pick: () => navigate(to) }))}
      />
    );
  return (
    <span className="top-ways log-others">
      {pages.map(({ id, to }) => (
        <Link key={id} className="top-link" to={to}>
          {t(`view.${id}`)}
        </Link>
      ))}
    </span>
  );
}

/** One message: who it was for and what became of it. A failed one is answered with a call; the rest is behind the dots. */
function MessageCard({ message: m, unit, next }: { message: LoggedMessage; unit: boolean; /** The first on the page. */ next: boolean }) {
  const { t, i18n } = useTranslation(["messages", "desk"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const navigate = useNavigate();
  const failed = m.deliveryState === "FAILED";
  const name = m.person.name ?? t("unknown");
  const number = m.person.phoneE164;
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
  const actions = [
    ...(number && !failed
      ? [{ key: "call", label: t("call", { number }), icon: Phone, pick: () => window.open(`tel:${number}`, "_self") }]
      : []),
    ...(m.visit?.startAt
      ? [
          {
            key: "visit",
            label: t("visit", { day: dayShort(m.visit.startAt, lng), time: clock.time(m.visit.startAt) }),
            icon: Calendar,
            pick: () => navigate(`/console/visits/${encodeURIComponent(m.appointmentId)}`),
          },
        ]
      : []),
  ];
  return (
    <li className="desk-card log-message">
      <b className="day-row-at">{clock.time(m.settledAt)}</b>
      <div className="day-row-who">
        <b>{name}</b>
        <strong className={TONE[m.deliveryState]}>{t(`state.${m.deliveryState}`)}</strong>
        <span>{t(`kind.${m.kind}`, { defaultValue: m.kind })}</span>
        <span>{t(`channel.${m.channel}`)}</span>
        {unit && m.clinicName && <span>{m.clinicName}</span>}
        {failed && !number && <span>{t("noPhone")}</span>}
        {why &&
          (m.failureReason ? (
            <details className="log-why">
              <summary>{why}</summary>
              <p>{t("why.said", { words: m.failureReason })}</p>
            </details>
          ) : (
            <p className="log-why">{why}</p>
          ))}
      </div>
      {failed && number && (
        <a className={`do${next ? " do-next" : ""}`} href={`tel:${number}`} aria-label={t("callNamed", { name, number })}>
          <Phone size={17} />
          {t("call", { number })}
        </a>
      )}
      {actions.length > 0 && <RowActions label={t("moreFor", { name })} title={name} actions={actions} />}
    </li>
  );
}
