/**
 * The pieces of a report (Reports.tsx): its charts, in the look of the
 * hospital's (HospitalCharts.tsx), and the detail beside them. Every colour
 * has its number in words beside it, and each piece says so when it has none.
 */

import { type CSSProperties, useState } from "react";
import { useTranslation } from "react-i18next";

import { RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { DonutChart } from "../components/ExpressiveCharts";
import { Building, ChevronRight, Shield, Users } from "../components/icons";
import { WavyShare } from "./HospitalCharts";
import { attendanceOf, type QueueFigures, type ReportComparison } from "../utils/reportExport";
import { type Counts, type Ending, endings, intlOf, keptWindow, queueFacts, type Rate, type Report, type Span } from "./reportView";

const COLOR: Record<Ending, string> = {
  attended: "#10b981",
  cancelled: "#f59e0b",
  lateCancelled: "#b26a00",
  noShow: "#f43f5e",
  open: "#94a3b8",
};
const CHANNEL_COLOR: Record<string, string> = { ONLINE: "#3b82f6", WALK_IN: "#06b6d4", PHONE: "#8b5cf6", REFERRAL: "#ec4899" };
const OTHER_COLOR = "#64748b";

function useFigures() {
  const { t, i18n } = useTranslation("reports");
  const number = new Intl.NumberFormat(intlOf(i18n.resolvedLanguage ?? i18n.language));
  return {
    t,
    n: (value: number) => number.format(value),
    percent: (rate: number | null | undefined) => (rate == null ? t("notYet") : `${Math.round(rate * 100)}%`),
    minutes: (value: number | null) => {
      if (value === null) return t("queue.unknown");
      const whole = Math.round(value);
      return whole < 60
        ? t("minutes", { n: whole })
        : t("hoursMinutes", { hours: Math.floor(whole / 60), minutes: String(whole % 60).padStart(2, "0") });
    },
  };
}

/* -------------------------------------------------------------- charts */

/**
 * The page's one result, the largest thing on it and on no card: of those who
 * were due, how many came. Before anybody was due, how many are booked.
 */
export function Result({ report }: { report: Report }) {
  const { t, n, percent } = useFigures();
  const due = report.attended + report.noShow;
  const rate = attendanceOf(report);
  return (
    <section className="report-result" aria-label={t("statement")}>
      <p>
        <strong>{due ? percent(rate) : n(report.booked)}</strong>{" "}
        <span>{due ? t("came", { count: due, attended: report.attended }) : t("noneDue", { count: report.booked })}</span>
      </p>
      {due > 0 && rate !== null && <WavyShare share={rate} label={t("attendance")} />}
    </section>
  );
}

export function Endings({ report }: { report: Report }) {
  const { t, n } = useFigures();
  const shown = endings(report).filter((e) => e.value > 0);
  const open = shown.find((e) => e.id === "open")?.value ?? 0;
  return (
    <section className="chart-card" aria-label={t("ended.title")}>
      <h3>{t("ended.title")}</h3>
      <p className="chart-said">
        {t("booked", { count: report.booked })}
        {open > 0 && `, ${t("ended.open", { count: open })}`}
      </p>
      <DonutChart
        segments={shown.map((e) => ({ id: e.id, label: t(`ending.${e.id}`), value: e.value, color: COLOR[e.id] }))}
        ariaLabel={shown.map((e) => `${t(`ending.${e.id}`)}: ${n(e.value)}`).join(", ")}
        bare
        format={n}
      />
    </section>
  );
}

export function Channels({ report }: { report: Report }) {
  const { t, n } = useFigures();
  const rows = (report.byChannel ?? []).filter((c) => c.booked > 0);
  if (!rows.length) return null;
  const name = (channel: string) => t(`channel.${channel}`, { defaultValue: channel });
  return (
    <section className="chart-card" aria-label={t("channels.title")}>
      <h3>{t("channels.title")}</h3>
      <DonutChart
        segments={rows.map((c) => ({
          id: c.channel,
          label: name(c.channel),
          value: c.booked,
          color: CHANNEL_COLOR[c.channel] ?? OTHER_COLOR,
        }))}
        ariaLabel={rows.map((c) => `${name(c.channel)}: ${n(c.booked)}`).join(", ")}
        bare
        format={n}
      />
    </section>
  );
}

type UnitFigures = NonNullable<Report["units"]>[number];
const unitName = (u: UnitFigures) => u.clinicName ?? u.clinicId;
const byBooked = (a: Counts, b: Counts) => b.booked - a.booked;

/** Every unit to one scale, the busiest first; a bar opens that unit's report. */
export function UnitVolumes({ units, onPick }: { units: UnitFigures[]; onPick: (id: string) => void }) {
  const { t, n } = useFigures();
  const [at, setAt] = useState<string | null>(null);
  const busy = units.filter((u) => u.booked > 0).sort(byBooked);
  if (!busy.length) return null;
  const top = busy[0]!.booked;
  const words = (u: UnitFigures) =>
    endings(u)
      .filter((e) => e.value > 0)
      .map((e) => `${t(`ending.${e.id}`)} ${n(e.value)}`)
      .join(", ");
  const shown = busy.find((u) => u.clinicId === at);
  const drawn = endings({
    booked: busy.reduce((sum, u) => sum + u.booked, 0),
    attended: busy.reduce((sum, u) => sum + u.attended, 0),
    noShow: busy.reduce((sum, u) => sum + u.noShow, 0),
    cancelled: busy.reduce((sum, u) => sum + u.cancelled, 0),
    lateCancelled: busy.reduce((sum, u) => sum + u.lateCancelled, 0),
  }).filter((e) => e.value > 0);
  return (
    <section className="chart-card chart-wide" aria-label={t("volumes.title")}>
      <h3>{t("volumes.title")}</h3>
      <p className="chart-said" aria-live="polite">
        {shown ? `${unitName(shown)}: ${words(shown)}` : t("volumes.note")}
      </p>
      <ul className="chart-bars report-bars" onMouseLeave={() => setAt(null)}>
        {busy.map((u, i) => (
          <li key={u.clinicId}>
            <button
              type="button"
              className={at && at !== u.clinicId ? "chart-dim" : undefined}
              style={{ "--i": i } as CSSProperties}
              aria-label={`${unitName(u)}: ${words(u)}`}
              onMouseEnter={() => setAt(u.clinicId)}
              onFocus={() => setAt(u.clinicId)}
              onBlur={() => setAt(null)}
              onClick={() => onPick(u.clinicId)}
            >
              <span className="chart-unit">{unitName(u)}</span>
              <span className="chart-track">
                <span className="chart-bar" style={{ width: `${(u.booked / top) * 100}%` }}>
                  {endings(u)
                    .filter((e) => e.value > 0)
                    .map((e) => (
                      <span key={e.id} style={{ flexGrow: e.value, background: COLOR[e.id] }} />
                    ))}
                </span>
              </span>
              <b>{n(u.booked)}</b>
            </button>
          </li>
        ))}
      </ul>
      <p className="chart-legend">
        {drawn.map((e) => (
          <span key={e.id}>
            <i style={{ background: COLOR[e.id] }} aria-hidden="true" />
            {t(`ending.${e.id}`)}
          </span>
        ))}
      </p>
    </section>
  );
}

/** This period beside the one before it: two bars a figure, and the difference in words. */
export function Compared({ comparison, span }: { comparison: ReportComparison; span: Span }) {
  const { t, n, percent } = useFigures();
  const { counts, attendance } = comparison;
  const kinds = ["booked", "attended", "cancelled", "lateCancelled", "noShow"] as const;
  const top = Math.max(1, ...kinds.flatMap((k) => [counts[k].before, counts[k].after]));
  const by = (change: number, words: string) =>
    change === 0 ? t("compare.same") : t(change > 0 ? "compare.up" : "compare.down", { by: words });
  const rows = [
    ...kinds.map((k) => ({
      id: k as string,
      label: t(k === "booked" ? "bookedLabel" : `ending.${k}`),
      now: n(counts[k].after),
      said: t("compare.was", { before: n(counts[k].before), change: by(counts[k].change, n(Math.abs(counts[k].change))) }),
      shares: [counts[k].before / top, counts[k].after / top],
    })),
    {
      id: "attendance",
      label: t("attendance"),
      now: percent(attendance.after),
      said:
        attendance.points === null
          ? t("compare.nothing")
          : t("compare.was", {
              before: percent(attendance.before),
              change: by(attendance.points, t("compare.points", { count: Math.abs(attendance.points) })),
            }),
      shares: [attendance.before ?? 0, attendance.after ?? 0],
    },
  ];
  return (
    <section className="chart-card report-compared" aria-label={t(`compare.title.${span}`)}>
      <h3>{t(`compare.title.${span}`)}</h3>
      <p className="chart-said">{t("compare.note")}</p>
      <dl>
        {rows.map((row) => (
          <div key={row.id}>
            <dt>{row.label}</dt>
            <dd className="report-now">{row.now}</dd>
            <dd className="report-was">{row.said}</dd>
            <dd className="report-pair" aria-hidden="true">
              {row.shares.map((share, i) => (
                <span key={i} className={i ? "report-bar-now" : "report-bar-was"} style={{ width: `${share * 100}%` }} />
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <p className="chart-legend">
        <span>
          <i className="report-bar-was" aria-hidden="true" />
          {t("compare.before")}
        </span>
        <span>
          <i className="report-bar-now" aria-hidden="true" />
          {t("compare.now")}
        </span>
      </p>
    </section>
  );
}

/* -------------------------------------------------------------- detail */

function RateBar({ rate, label }: { rate: number | null; label: string }) {
  const { percent } = useFigures();
  const value = Math.round((rate ?? 0) * 100);
  return (
    <span className="report-rate">
      <span className="report-rate-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
        <span style={{ width: `${value}%` }} />
      </span>
      <b>{percent(rate)}</b>
    </span>
  );
}

/** Every unit as its own card; one opens that unit's report. */
export function UnitCards({ units, onPick }: { units: UnitFigures[]; onPick: (id: string) => void }) {
  const { t, n } = useFigures();
  if (!units.length) return <EmptyState icon={Building} title={t("units.none")} body={t("units.noneBody")} />;
  return (
    <ul className="report-units" aria-label={t("tab.units")}>
      {[...units].sort(byBooked).map((u) => (
        <li key={u.clinicId}>
          <RippleButton className="report-unit" onClick={() => onPick(u.clinicId)}>
            <b>{unitName(u)}</b>
            <ChevronRight size={18} />
            <span>{u.booked ? t("counts", { booked: n(u.booked), attended: n(u.attended), noShow: n(u.noShow) }) : t("units.quiet")}</span>
            {u.booked > 0 && <RateBar rate={attendanceOf(u)} label={t("rateOf", { name: unitName(u) })} />}
          </RippleButton>
        </li>
      ))}
    </ul>
  );
}

export function Attendance({ report }: { report: Report }) {
  const { t } = useFigures();
  const groups: { id: "channel" | "bookedBy" | "reminder"; rows: (Rate & { key: string })[] }[] = [
    { id: "channel", rows: (report.byChannel ?? []).map((r) => ({ ...r, key: r.channel })) },
    { id: "bookedBy", rows: (report.byBookedBy ?? []).map((r) => ({ ...r, key: r.bookedBy })) },
    { id: "reminder", rows: (report.byReminder ?? []).map((r) => ({ ...r, key: r.reminder })) },
  ];
  const filled = groups.filter((g) => g.rows.length);
  if (!filled.length) return <EmptyState icon={Users} title={t("attendanceNone.title")} body={t("attendanceNone.body")} />;
  return (
    <div className="report-rates">
      {filled.map((g) => (
        <RateCard key={g.id} id={g.id} rows={g.rows} />
      ))}
    </div>
  );
}

function RateCard({ id, rows }: { id: "channel" | "bookedBy" | "reminder"; rows: (Rate & { key: string })[] }) {
  const { t, n } = useFigures();
  return (
    <section className="report-card" aria-label={t(`by.${id}`)}>
      <h3>{t(`by.${id}`)}</h3>
      <p>{t(`by.${id}Note`)}</p>
      <ul>
        {rows.map((row) => {
          const label = t(`${id}.${row.key}`, { defaultValue: row.key });
          return (
            <li key={row.key}>
              <b>{label}</b>
              <span>{t("counts", { booked: n(row.booked), attended: n(row.attended), noShow: n(row.noShow) })}</span>
              <RateBar rate={row.attendance} label={t("rateOf", { name: label })} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function Queue({ queue }: { queue: QueueFigures }) {
  const { t, n, minutes } = useFigures();
  const kept = keptWindow(queue);
  const facts = [
    ...queueFacts(queue).map((f) => ({ id: f.id, label: t(`queue.${f.id}`), value: "count" in f ? n(f.count) : minutes(f.minutes) })),
    ...Object.entries(queue.byChannel).map(([channel, count]) => ({
      id: channel,
      label: t(`queue.taken.${channel}`, { defaultValue: channel }),
      value: n(count),
    })),
  ];
  return (
    <section className="report-queue" aria-label={t("queue.title")}>
      <p className="set-note">
        <Shield size={20} />
        <span>{t("queue.note")}</span>
      </p>
      <dl className="report-facts">
        <div className="report-fact-wide">
          <dt>{t("queue.kept")}</dt>
          <dd>{kept ? t("queue.keptOf", { kept: n(kept.kept), count: kept.of }) : t("queue.keptNone")}</dd>
        </div>
        {facts.map((f) => (
          <div key={f.id}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function Ledger({ ledger }: { ledger: Report["ledger"] }) {
  const { t, n } = useFigures();
  const lists = ledger?.entries
    ? [
        {
          id: "refunds",
          rows: ledger.byEntitlement.map((e) => ({ ...e, label: t(`refund.${e.entitlement}`, { defaultValue: e.entitlement }) })),
        },
        { id: "bands", rows: ledger.byBand.map((b) => ({ ...b, label: b.practice })) },
      ]
    : [];
  return (
    <>
      <p className="set-note">
        <Shield size={20} />
        <span>{t("fees.note")}</span>
      </p>
      {!lists.length && <EmptyState icon={Shield} title={t("fees.none")} body={t("fees.noneBody")} />}
      {lists.map(({ id, rows }) => (
        <section key={id} className="report-card" aria-label={t(`fees.${id}`)}>
          <h3>{t(`fees.${id}`)}</h3>
          <ul>
            {rows.map((row) => (
              <li key={row.label}>
                <b>{row.label}</b>
                <strong>
                  {n(row.amountMinor)} {ledger!.currency}
                </strong>
                <span>{t("fees.visits", { count: row.entries })}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
