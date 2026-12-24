/** What became of the hospital's messages, in one colour each and as a ring. */

import { useTranslation } from "react-i18next";

import { DonutChart } from "../components/ExpressiveCharts";
import type { Part } from "./logParts";
import type { Counts, MessageState } from "./messageView";

/** Each state's colour, in the statement's own hue for what arrived. */
export const STATE_COLOR: Record<MessageState, string> = {
  FAILED: "var(--status-cancelled)",
  DELIVERED: "var(--blue-700)",
  SENT: "color-mix(in srgb, var(--blue-400) 48%, #ffffff)",
  CANCELLED: "#94a3b8",
};

/** What became of some messages, as the parts of a chart. */
export function useParts() {
  const { t } = useTranslation("messages");
  return (counts: Counts): Part[] =>
    (["DELIVERED", "SENT", "FAILED", "CANCELLED"] as const).map((id) => ({
      label: t(`state.${id}`),
      color: STATE_COLOR[id],
      value: counts[id],
    }));
}

export function Outcomes({ counts, title, note }: { counts: Counts; title: string; note?: string }) {
  const { t, i18n } = useTranslation("messages");
  const parts = useParts()(counts).filter((p) => p.value > 0);
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  return (
    <section className="chart-card log-card" aria-label={title}>
      <h3>{title}</h3>
      {note && <p className="chart-said">{note}</p>}
      <DonutChart
        segments={parts.map((p) => ({ ...p, id: p.label }))}
        ariaLabel={parts.map((p) => `${p.label}: ${p.value}`).join(", ")}
        centerValue={total.toLocaleString(i18n.resolvedLanguage === "fr" ? "fr-FR" : "en-GB")}
        centerSub={t("total", { count: total })}
        size={180}
      />
    </section>
  );
}
