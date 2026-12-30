/**
 * The month's message usage (ADR 0031): how many messages went out, by unit,
 * kind, channel and what became of them, and the same as a file. Counts only.
 * No price, and nothing here claims what messaging saved (FR-MSR-04).
 */

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { EmptyState } from "../components/EmptyState";
import { Building, Chart, Mail } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PageTop } from "../components/PageTop";
import { dayShort } from "../patient/homeText";
import { TENANT } from "../tenant";
import { exportUsage } from "../utils/usageExport";
import { noonOf, today, useStaffData } from "./data";
import { Bars, Broken, Pick, useAddress } from "./logParts";
import { Outcomes, useParts } from "./messageCharts";
import { type Usage, usageBy } from "./messageView";
import { ReportDownload } from "./ReportDownload";
import { Snackbar } from "./Snackbar";
import { useLive } from "./useLive";

/** This month and the ones before it that are offered. */
const MONTHS = 3;
const SLOW = { every: 5 * 60_000 };
/** What the log says for a message that belongs to no unit. */
const NO_UNIT = "-";

function monthsBack(lng: string): { id: string; label: string }[] {
  const [year, month] = today().split("-").map(Number) as [number, number];
  const named = new Intl.DateTimeFormat(lng === "fr" ? "fr-FR" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return Array.from({ length: MONTHS }, (_, back) => {
    const first = new Date(Date.UTC(year, month - 1 - back, 1));
    return { id: first.toISOString().slice(0, 7), label: named.format(first) };
  });
}

export function UsageStatement() {
  const { t, i18n } = useTranslation("messages");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state: directory } = useStaffData();
  const { params, go } = useAddress();
  const months = useMemo(() => monthsBack(lng), [lng]);
  const month = months.find((m) => m.id === params.get("month")) ?? months[0]!;
  const { live, again } = useLive<Usage>(`/messages/usage?month=${month.id}`, SLOW);
  const found = live.status === "ready" ? live.data : null;
  const parts = useParts();

  const clinics = directory.status === "ready" ? directory.data.clinics : [];
  const unitName = (id: string) => clinics.find((c) => c.clinicId === id)?.name ?? (id === NO_UNIT ? t("usage.noUnit") : id);
  const kindName = (id: string) => t(`kind.${id}`, { defaultValue: id });
  const channelName = (id: string) => t(`channel.${id}`, { defaultValue: id });
  const rows = (key: "clinicId" | "kind" | "channel", label: (id: string) => string) =>
    usageBy(found?.lines ?? [], key).map((row) => ({ id: row.id, label: label(row.id), parts: parts(row.counts) }));
  const counts = { DELIVERED: 0, SENT: 0, FAILED: 0, CANCELLED: 0 };
  for (const { counts: some } of usageBy(found?.lines ?? [], "channel"))
    for (const id of Object.keys(counts) as (keyof typeof counts)[]) counts[id] += some[id];

  const [said, setSaid] = useState<string | null>(null);
  const save = (format: "pdf" | "xlsx") => {
    if (!found) return;
    const word = (id: string) => t(`usage.file.${id}`);
    exportUsage(format, {
      hospital: TENANT.name,
      title: word("name"),
      month: month.label,
      total: found.messages,
      basis: t("usage.basis"),
      labels: { hospital: word("hospital"), month: t("month"), made: word("made"), total: word("count") },
      head: [word("unit"), word("kind"), word("channel"), word("state"), word("count")],
      rows: found.lines.map((l) => [
        unitName(l.clinicId),
        kindName(l.kind),
        channelName(l.channel),
        t(`state.${l.state}`, { defaultValue: l.state }),
        l.count,
      ]),
    }).catch(() => setSaid(word("failed")));
  };

  return (
    <>
      <PageTop
        back={{ to: "/console/messages", text: t("back") }}
        title={t("view.usage")}
        under={
          <Pick
            label={t("month")}
            value={month.id}
            width={220}
            options={months}
            onChange={(id) => go({ month: id === months[0]?.id ? null : id })}
          />
        }
        tools={
          <>
            <Link className="top-link" to="/console/messages?view=delivery">
              {t("view.delivery")}
            </Link>
            {Boolean(found?.messages) && (
              <ReportDownload
                admin
                label={t("usage.save")}
                formats={[
                  { id: "pdf", label: "PDF", hint: t("usage.file.pdf"), pick: () => save("pdf") },
                  { id: "xlsx", label: "Excel", hint: t("usage.file.xlsx"), pick: () => save("xlsx") },
                ]}
              />
            )}
          </>
        }
      />
      {live.status === "loading" ? (
        <LoadingPane label={t("usage.loading")} />
      ) : !found ? (
        <Broken icon={Chart} title={t("usage.broken")} again={again} />
      ) : !found.messages ? (
        <EmptyState
          icon={Chart}
          title={t("usage.none", { month: month.label })}
          body={t("usage.noneBody")}
          points={[
            { icon: Building, text: t("usage.byUnit") },
            { icon: Mail, text: t("usage.byKind") },
          ]}
        />
      ) : (
        <div className="log-cols">
          <aside className="log-aside" aria-label={t("summary")}>
            <p className="top-line">
              <strong>{t("usage.total", { count: found.messages })}</strong>,{" "}
              <span>{t("usage.range", { from: dayShort(noonOf(found.from), lng), to: dayShort(noonOf(found.to), lng) })}</span>
            </p>
            <Outcomes counts={counts} title={t("chart.outcomes")} />
          </aside>
          <section className="log-main log-scroll" aria-label={t("view.usage")}>
            <Bars title={t("usage.byUnit")} note={t("chart.kindsNote")} rows={rows("clinicId", unitName)} />
            <Bars title={t("usage.byKind")} note={t("chart.kindsNote")} rows={rows("kind", kindName)} />
            <Bars title={t("usage.byChannel")} note={t("chart.kindsNote")} rows={rows("channel", channelName)} />
            <p className="log-foot">{t("usage.basis")}</p>
          </section>
        </div>
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </>
  );
}
