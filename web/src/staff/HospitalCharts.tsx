/**
 * The hospital's week in charts, in Material 3 Expressive: how the visits
 * ended, the messages of each day, and every unit side by side. Each chart is
 * its own card with its own empty state.
 *
 * Nothing is told by colour alone: the ring's legend carries every number, and
 * a column or a bar says its figures in words when it is pointed at, tapped or
 * focused. Amber sits between green and red, so the two that are hard to tell
 * apart for some readers never touch.
 */

import { type CSSProperties, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { DonutChart } from "../components/ExpressiveCharts";
import { EmptyState } from "../components/EmptyState";
import { Building, Chart, Mail } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { dayShort } from "../patient/homeText";
import { attendanceOf, noonOf } from "./data";
import { type Delivery, endingsOf, type HospitalReport, messageDays, tickOf, type UnitFigures } from "./hospitalView";
import type { Live } from "./useLive";

const ENDINGS = [
  { id: "attended", color: "#10b981" },
  { id: "cancelled", color: "#f59e0b" },
  { id: "noShow", color: "#f43f5e" },
  { id: "open", color: "#94a3b8" },
] as const;

export function HospitalCharts({
  report,
  delivery,
  names,
  onReport,
  onDelivery,
}: {
  report: Live<HospitalReport>;
  delivery: Live<Delivery>;
  /** Each unit's name, by its id. */
  names: Map<string, string>;
  onReport: () => void;
  onDelivery: () => void;
}) {
  const { t } = useTranslation("hospital");
  const week = report.status === "ready" ? report.data : null;
  const days = delivery.status === "ready" ? messageDays(delivery.data) : [];
  const units = (week?.units ?? []).filter((u) => u.booked > 0 && names.has(u.clinicId)).sort((a, b) => b.booked - a.booked);
  return (
    <div className="charts">
      <ChartCard
        id="visits"
        icon={Chart}
        status={report.status}
        again={onReport}
        empty={!week?.booked}
        note={week ? t("charts.visits.note", { count: week.booked }) : undefined}
      >
        {week && <Visits week={week} />}
      </ChartCard>
      <ChartCard id="messages" icon={Mail} status={delivery.status} again={onDelivery} empty={!days.some((d) => d.sent)}>
        <Messages days={days} />
      </ChartCard>
      <ChartCard id="units" icon={Building} status={report.status} again={onReport} empty={!units.length} wide>
        <UnitBars units={units} names={names} />
      </ChartCard>
    </div>
  );
}

function ChartCard({
  id,
  icon,
  status,
  again,
  empty,
  note,
  wide,
  children,
}: {
  id: "visits" | "messages" | "units";
  icon: typeof Chart;
  status: Live<unknown>["status"];
  again: () => void;
  empty: boolean;
  note?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation(["hospital", "desk"]);
  const title = t(`charts.${id}.title`);
  if (status === "failed")
    return (
      <section className={wide ? "chart-wide" : undefined} aria-label={title}>
        <EmptyState icon={icon} title={t(`charts.${id}.broken`)} body={t("desk:broken.body")}>
          <button type="button" className="account-change" onClick={again}>
            {t("desk:tryAgain")}
          </button>
        </EmptyState>
      </section>
    );
  if (status === "ready" && empty)
    return (
      <section className={wide ? "chart-wide" : undefined} aria-label={title}>
        <EmptyState icon={icon} title={t(`charts.${id}.none`)} body={t(`charts.${id}.noneBody`)} />
      </section>
    );
  return (
    <section className={`chart-card${wide ? " chart-wide" : ""}`} aria-label={title}>
      <h3>{title}</h3>
      {note && <p className="chart-said">{note}</p>}
      {status === "loading" ? <LoadingPane className="compact" label={t("charts.loading")} /> : children}
    </section>
  );
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <p className="chart-legend">
      {items.map((item) => (
        <span key={item.label}>
          <i style={{ background: item.color }} aria-hidden="true" />
          {item.label}
        </span>
      ))}
    </p>
  );
}

function Visits({ week }: { week: HospitalReport }) {
  const { t } = useTranslation("hospital");
  const ends = endingsOf(week);
  const share = attendanceOf(week);
  return (
    <DonutChart
      segments={ENDINGS.filter((e) => ends[e.id] > 0).map((e) => ({
        id: e.id,
        label: t(`charts.ending.${e.id}`),
        value: ends[e.id],
        color: e.color,
      }))}
      ariaLabel={ENDINGS.map((e) => `${t(`charts.ending.${e.id}`)}: ${ends[e.id]}`).join(", ")}
      centerValue={share === null ? String(week.booked) : `${Math.round(share * 100)}%`}
      centerSub={share === null ? t("charts.visits.booked") : t("charts.visits.came")}
      size={190}
    />
  );
}

const SENT = { ok: "var(--admin-base)", failed: "var(--status-cancelled)", waiting: "#c4b2f3" };

/** A column for each day: what arrived, what failed, and what no carrier has answered for. */
function Messages({ days }: { days: ReturnType<typeof messageDays> }) {
  const { t, i18n } = useTranslation("hospital");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const [at, setAt] = useState<string | null>(null);
  const shown = days.find((d) => d.day === at);
  const top = tickOf(Math.max(...days.map((d) => d.sent)));
  const words = (d: { delivered: number; failed: number; waiting: number }) =>
    [
      t("charts.messages.delivered", { count: d.delivered }),
      t("charts.messages.failed", { count: d.failed }),
      ...(d.waiting ? [t("charts.messages.waiting", { count: d.waiting })] : []),
    ].join(", ");
  const all = days.reduce(
    (sum, d) => ({ delivered: sum.delivered + d.delivered, failed: sum.failed + d.failed, waiting: sum.waiting + d.waiting }),
    { delivered: 0, failed: 0, waiting: 0 },
  );
  const weekday = new Intl.DateTimeFormat(lng === "fr" ? "fr-FR" : "en-GB", { weekday: "short" });
  return (
    <>
      <p className="chart-said" aria-live="polite">
        {shown ? `${dayShort(noonOf(shown.day), lng)}: ${words(shown)}` : words(all)}
      </p>
      <div className="chart-plot">
        {[top, top / 2, 0].map((tick) => (
          <span key={tick} className="chart-tick" style={{ bottom: `${(tick / top) * 100}%` }} aria-hidden="true">
            <span>{tick}</span>
          </span>
        ))}
        <ul className="chart-columns" onMouseLeave={() => setAt(null)}>
          {days.map((d, i) => (
            <li key={d.day}>
              <button
                type="button"
                className={`chart-column${at && at !== d.day ? " chart-dim" : ""}`}
                style={{ "--i": i } as CSSProperties}
                aria-label={`${dayShort(noonOf(d.day), lng)}: ${words(d)}`}
                onMouseEnter={() => setAt(d.day)}
                onFocus={() => setAt(d.day)}
                onBlur={() => setAt(null)}
                onClick={() => setAt(d.day)}
              >
                <span className="chart-stack" style={{ height: `${(d.sent / top) * 100}%` }}>
                  {d.failed > 0 && <span style={{ flexGrow: d.failed, background: SENT.failed }} />}
                  {d.waiting > 0 && <span style={{ flexGrow: d.waiting, background: SENT.waiting }} />}
                  {d.delivered > 0 && <span style={{ flexGrow: d.delivered, background: SENT.ok }} />}
                </span>
              </button>
              <span className="chart-day" aria-hidden="true">
                {weekday.format(noonOf(d.day))}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <Legend
        items={[
          { label: t("charts.messages.ok"), color: SENT.ok },
          { label: t("charts.messages.bad"), color: SENT.failed },
          ...(all.waiting ? [{ label: t("charts.messages.sent"), color: SENT.waiting }] : []),
        ]}
      />
    </>
  );
}

/** Every unit to one scale, the busiest first; a bar opens the unit's day. */
function UnitBars({ units, names }: { units: UnitFigures[]; names: Map<string, string> }) {
  const { t } = useTranslation("hospital");
  const [at, setAt] = useState<string | null>(null);
  const top = Math.max(1, ...units.map((u) => u.booked));
  const words = (u: UnitFigures) => {
    const ends = endingsOf(u);
    return ENDINGS.filter((e) => ends[e.id] > 0)
      .map((e) => `${t(`charts.ending.${e.id}`)} ${ends[e.id]}`)
      .join(", ");
  };
  const shown = units.find((u) => u.clinicId === at);
  return (
    <>
      <p className="chart-said" aria-live="polite">
        {shown ? `${names.get(shown.clinicId)}: ${words(shown)}` : t("charts.units.note")}
      </p>
      <ul className="chart-bars" onMouseLeave={() => setAt(null)}>
        {units.map((u, i) => {
          const ends = endingsOf(u);
          return (
            <li key={u.clinicId}>
              <Link
                to={`/console?clinic=${encodeURIComponent(u.clinicId)}`}
                className={at && at !== u.clinicId ? "chart-dim" : undefined}
                style={{ "--i": i } as CSSProperties}
                aria-label={`${names.get(u.clinicId)}: ${words(u)}`}
                onMouseEnter={() => setAt(u.clinicId)}
                onFocus={() => setAt(u.clinicId)}
                onBlur={() => setAt(null)}
              >
                <span className="chart-unit">{names.get(u.clinicId)}</span>
                <span className="chart-track">
                  <span className="chart-bar" style={{ width: `${(u.booked / top) * 100}%` }}>
                    {ENDINGS.filter((e) => ends[e.id] > 0).map((e) => (
                      <span key={e.id} style={{ flexGrow: ends[e.id], background: e.color }} />
                    ))}
                  </span>
                </span>
                <b>{u.booked}</b>
              </Link>
            </li>
          );
        })}
      </ul>
      <Legend items={ENDINGS.map((e) => ({ label: t(`charts.ending.${e.id}`), color: e.color }))} />
    </>
  );
}

/** Material's wavy progress: the share of patients who came, drawn as a wave on a still track. */
export function WavyShare({ share, label }: { share: number; label: string }) {
  // Longer than any screen's bar; what is past its share is hidden.
  const WIDTH = 1200;
  const WAVE = 24;
  const wave = `M0 8 ${Array.from({ length: Math.ceil(WIDTH / WAVE) + 2 }, () => `q${WAVE / 4} -8 ${WAVE / 2} 0 t${WAVE / 2} 0`).join(" ")}`;
  const percent = Math.round(share * 100);
  return (
    <span className="wavy" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span className="wavy-done" style={{ width: `${percent}%` }}>
        <svg width={WIDTH + WAVE} height="16" aria-hidden="true">
          <path d={wave} />
        </svg>
      </span>
      {percent < 98 && <span className="wavy-rest" />}
    </span>
  );
}
