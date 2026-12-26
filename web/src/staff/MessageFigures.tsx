/**
 * How reliably messages reach patients, for an administrator (FR-MSG-06): the
 * providers' own reports over a period, day by day, what the texts cost, and
 * whether the senders can reach anyone beyond approved addresses.
 */

import { type CSSProperties, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { EmptyState } from "../components/EmptyState";
import { Chart, Mail, Phone, Shield } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PageTop } from "../components/PageTop";
import { SelectMenu } from "../components/Pickers";
import { dayShort } from "../patient/homeText";
import { noonOf } from "./data";
import { type Channel, messageDays, tickOf } from "./hospitalView";
import { WavyShare } from "./HospitalCharts";
import { Broken, Legend, Pick, useAddress } from "./logParts";
import { STATE_COLOR } from "./messageCharts";
import { totalsOf } from "./messageView";
import { useLive } from "./useLive";

/** The periods offered, in days; the service reads 31 at most (messages.MAX_DAYS). */
const PERIODS = ["7", "14", "30"];
const PERIOD = "14";
/** More days than this and only every few are named under the chart. */
const NAMED_DAYS = 7;
/** The providers report slowly, and each reading covers every unit. */
const SLOW = { every: 5 * 60_000 };

type Email = Channel & {
  bounced: number;
  complained: number;
  deliveryRate: number | null;
  bounceRate: number | null;
  complaintRate: number | null;
};
type Sms = Channel & { deliveryRate: number | null; spendUsd: string };
type Day = { day: string; email: Email; sms: Sms };
interface Delivery {
  senders: { identity: string; verified: boolean; sendingEnabled: boolean; sandbox: boolean }[] | null;
  sms: { sandbox: boolean } | null;
  totals: { email: Email; sms: Sms };
  days: Day[];
}

/** A share to one decimal, or that there was nothing to share out. */
function useWords() {
  const { t, i18n } = useTranslation("messages");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const percent = new Intl.NumberFormat(lng === "fr" ? "fr-FR" : "en-GB", { style: "percent", maximumFractionDigits: 1 });
  return {
    t,
    lng,
    rate: (value: number | null) => (value == null ? t("delivery.nothing") : percent.format(value)),
    /**
     * Spend in US dollars and cents: AWS bills texts in dollars, in fractions
     * of a cent. Written "US$" so it never reads as the hospital's francs.
     */
    dollars: (amount: string) => {
      const value = Number(amount);
      return value > 0 && value < 0.01 ? t("delivery.underCent") : `US$${value.toFixed(2)}`;
    },
  };
}

export function DeliveryFigures() {
  const { t, rate, dollars } = useWords();
  const { params, go } = useAddress();
  const days = PERIODS.find((id) => id === params.get("days")) ?? PERIOD;
  const { live, again } = useLive<Delivery>(`/messages/delivery?days=${days}`, SLOW);
  const found = live.status === "ready" ? live.data : null;
  const all = found && totalsOf(found.totals);
  return (
    <>
      <PageTop
        back={{ to: "/console/messages", text: t("back") }}
        title={t("view.delivery")}
        under={
          <Pick
            label={t("period")}
            value={days}
            width={220}
            options={PERIODS.map((id) => ({ id, label: t("delivery.days", { count: Number(id) }) }))}
            onChange={(id) => go({ days: id === PERIOD ? null : id })}
          />
        }
        tools={
          <Link className="top-link" to="/console/messages?view=usage">
            {t("view.usage")}
          </Link>
        }
      />
      {live.status === "loading" ? (
        <LoadingPane label={t("delivery.loading")} />
      ) : !found || !all ? (
        <Broken icon={Chart} title={t("delivery.broken")} again={again} />
      ) : (
        <div className="log-cols">
          <aside className="log-aside" aria-label={t("summary")}>
            {all.sent > 0 && (
              <>
                <section className="report-result log-result" aria-label={t("day.share")}>
                  <p>
                    <strong>{rate(all.delivered / all.sent)}</strong>{" "}
                    <span>{t("delivery.of", { count: all.sent, delivered: all.delivered })}</span>
                  </p>
                  <WavyShare share={all.delivered / all.sent} label={t("day.share")} />
                  <p className="top-line">
                    <strong className={all.failed ? "said-bad" : "said-good"}>
                      {all.failed ? t("delivery.failed", { count: all.failed }) : t("delivery.noneFailed")}
                    </strong>
                    <span>{t("delivery.basis")}</span>
                  </p>
                </section>
                <dl className="desk-facts" aria-label={t("delivery.numbers")}>
                  {(
                    [
                      ["emailArrived", rate(found.totals.email.deliveryRate)],
                      ["bounced", rate(found.totals.email.bounceRate)],
                      ["spam", rate(found.totals.email.complaintRate)],
                      ["smsArrived", rate(found.totals.sms.deliveryRate)],
                      ["spend", dollars(found.totals.sms.spendUsd)],
                    ] as const
                  ).map(([id, value]) => (
                    <div key={id}>
                      <dt>{t(`delivery.${id}`)}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            <Senders found={found} />
          </aside>
          <section className="log-main log-scroll" aria-label={t("view.delivery")}>
            {all.sent ? (
              <>
                <Columns days={found.days} />
                <h2 className="log-day">{t("delivery.byDay")}</h2>
                <ul className="log-days" aria-label={t("delivery.byDay")}>
                  {[...found.days].reverse().map((d) => (
                    <DayCard key={d.day} day={d} />
                  ))}
                </ul>
              </>
            ) : (
              <EmptyState
                icon={Chart}
                title={t("delivery.none")}
                body={t("delivery.noneBody")}
                points={[
                  { icon: Mail, text: t("delivery.emailArrived") },
                  { icon: Phone, text: t("delivery.smsArrived") },
                  { icon: Chart, text: t("delivery.spend") },
                ]}
              />
            )}
          </section>
        </div>
      )}
    </>
  );
}

/** Who the hospital writes as, and whether the providers let it reach everyone yet. */
function Senders({ found }: { found: Delivery }) {
  const { t } = useWords();
  const mail = found.senders;
  const facts: [string, string][] = [
    ...(mail ?? []).map((s): [string, string] => [
      s.identity,
      t(!s.verified ? "senders.unverified" : s.sendingEnabled ? "senders.verified" : "senders.paused"),
    ]),
    [
      t("channel.EMAIL"),
      t(
        mail == null
          ? "senders.unknown"
          : !mail.length
            ? "senders.none"
            : mail.some((s) => s.sandbox)
              ? "senders.testEmail"
              : "senders.live",
      ),
    ],
    [t("channel.SMS"), t(found.sms == null ? "senders.unknown" : found.sms.sandbox ? "senders.testSms" : "senders.live")],
  ];
  return (
    <section className="chart-card log-card log-senders log-late" aria-label={t("senders.title")}>
      <h3>
        <Shield size={18} />
        {t("senders.title")}
      </h3>
      <dl>
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function DayCard({ day: d }: { day: Day }) {
  const { t, lng, dollars } = useWords();
  const row = (id: "EMAIL" | "SMS", { attempted, delivered }: Channel, more: string | false) =>
    attempted > 0 && (
      <span>
        {t(`channel.${id}`)}
        <b>{[t("delivery.of", { count: attempted, delivered }), more].filter(Boolean).join(", ")}</b>
      </span>
    );
  return (
    <li className="log-day-card">
      <h3>{dayShort(noonOf(d.day), lng)}</h3>
      {row("EMAIL", d.email, d.email.bounced > 0 && t("delivery.bouncedOf", { count: d.email.bounced }))}
      {row("SMS", d.sms, dollars(d.sms.spendUsd))}
      {d.email.attempted + d.sms.attempted === 0 && <span>{t("delivery.nothing")}</span>}
    </li>
  );
}

/** A column a day: what arrived, what failed, and what no carrier has answered for. */
function Columns({ days }: { days: Day[] }) {
  const { t, lng } = useWords();
  const [channel, setChannel] = useState<"every" | "EMAIL" | "SMS">("every");
  const [at, setAt] = useState<string | null>(null);
  const none = { attempted: 0, delivered: 0, failed: 0 };
  const shownDays = messageDays({
    days: days.map((d) => ({ day: d.day, email: channel === "SMS" ? none : d.email, sms: channel === "EMAIL" ? none : d.sms })),
  });
  const top = tickOf(Math.max(1, ...shownDays.map((d) => d.sent)));
  const every = Math.ceil(days.length / NAMED_DAYS);
  const all = shownDays.reduce(
    (sum, d) => ({ delivered: sum.delivered + d.delivered, failed: sum.failed + d.failed, waiting: sum.waiting + d.waiting }),
    { delivered: 0, failed: 0, waiting: 0 },
  );
  const words = (d: typeof all) =>
    (["delivered", "failed", "waiting"] as const)
      .filter((id) => id !== "waiting" || d.waiting)
      .map((id) => t(`delivery.said.${id}`, { count: d[id] }))
      .join(", ");
  const shown = shownDays.find((d) => d.day === at);
  const name = (day: string) => dayShort(noonOf(day), lng);
  return (
    <section className="chart-card log-card log-columns" aria-label={t("delivery.chart")}>
      <div className="log-card-head">
        <h3>{t("delivery.chart")}</h3>
        <SelectMenu
          className="log-pick log-pick-tint"
          label={t("channel.label")}
          value={channel}
          width={220}
          options={[
            { id: "every", label: t("channel.every") },
            { id: "SMS", label: t("channel.SMS") },
            { id: "EMAIL", label: t("channel.EMAIL") },
          ]}
          onChange={(id) => setChannel(id as typeof channel)}
        />
      </div>
      <p className="chart-said" aria-live="polite">
        {shown ? `${name(shown.day)}: ${words(shown)}` : words(all)}
      </p>
      <div className="chart-plot">
        {[top, top / 2, 0].map((tick) => (
          <span key={tick} className="chart-tick" style={{ bottom: `${(tick / top) * 100}%` }} aria-hidden="true">
            <span>{tick}</span>
          </span>
        ))}
        <ul className="chart-columns" onMouseLeave={() => setAt(null)}>
          {shownDays.map((d, i) => (
            <li key={d.day}>
              <button
                type="button"
                className={`chart-column${at && at !== d.day ? " chart-dim" : ""}`}
                style={{ "--i": i } as CSSProperties}
                aria-label={`${name(d.day)}: ${words(d)}`}
                onMouseEnter={() => setAt(d.day)}
                onFocus={() => setAt(d.day)}
                onBlur={() => setAt(null)}
                onClick={() => setAt(d.day)}
              >
                <span className="chart-stack" style={{ height: `${(d.sent / top) * 100}%` }}>
                  {d.failed > 0 && <span style={{ flexGrow: d.failed, background: STATE_COLOR.FAILED }} />}
                  {d.waiting > 0 && <span style={{ flexGrow: d.waiting, background: STATE_COLOR.SENT }} />}
                  {d.delivered > 0 && <span style={{ flexGrow: d.delivered, background: STATE_COLOR.DELIVERED }} />}
                </span>
              </button>
              {(shownDays.length - 1 - i) % every === 0 && (
                <span className="chart-day" aria-hidden="true">
                  {name(d.day).split(" ").slice(0, 2).join(" ")}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <Legend
        items={[
          { label: t("state.DELIVERED"), color: STATE_COLOR.DELIVERED },
          { label: t("state.FAILED"), color: STATE_COLOR.FAILED },
          ...(all.waiting ? [{ label: t("state.SENT"), color: STATE_COLOR.SENT }] : []),
        ]}
      />
    </section>
  );
}
