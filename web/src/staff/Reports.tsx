/**
 * Reports (FR-MSR-01, FR-MSR-02, FR-MSR-04, FR-MSR-07): a day, week, month or
 * year of a unit, or of the whole hospital for its administrator. How many of
 * those who were due came, how every visit ended, how it was booked, what the
 * general queue measured and what the fee ledger recorded.
 *
 * The page opens on its one result. What the report covers (day, week, month
 * or year, which one, which unit, and beside the one before) is one line under
 * the title that opens a sheet; the arrows go to the period before and after.
 *
 * What is asked for is in the address (?period=, date, clinic, compare, show),
 * so a report can be linked to and Back returns to the one before. Figures
 * only: a difference is shown, never a reason for it. The files keep the
 * documents' own English (utils/reportExport).
 *
 * On a wide screen the charts stay open with the detail beside them; on a
 * phone or a tablet the charts are the first of the tabs.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router-dom";

import type { Me } from "../api/client";
import { useSession } from "../auth/session";
import { RippleButton } from "../components/controls";
import { DatePickerMenu } from "../components/DatePickerMenu";
import { EmptyState } from "../components/EmptyState";
import { Building, Chart, ChevronLeft, ChevronRight } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PageTop } from "../components/PageTop";
import { Chevron, SelectMenu } from "../components/Pickers";
import { Go, Sheet } from "../components/Sheet";
import { Tabs } from "../components/Tabs";
import { useTier } from "../layout/fit";
import { TENANT } from "../tenant";
import { exportReportCsv, exportReportExcel, exportReportPdf } from "../utils/reportExport";
import { roleOf, today, useStaffData } from "./data";
import { ReportDownload } from "./ReportDownload";
import { Attendance, Channels, Compared, Endings, Ledger, Queue, Result, UnitCards, UnitVolumes } from "./ReportParts";
import { periodText, type Report, reportPath, SPANS, type Span, spanOf, startOf, stepped, whichPeriod } from "./reportView";
import { Segments, Switch } from "./settingsParts";
import { useLive } from "./useLive";

/** The unit picker's first choice. */
const EVERY = "every";
/** A report changes slowly; it is read again only now and then. */
const REFRESH_MS = 5 * 60_000;
type Show = "charts" | "units" | "attendance" | "queue" | "fees";

export function Reports() {
  const { state } = useSession();
  if (state.status !== "signed-in") return null;
  const role = roleOf(state.me);
  // Doctors have no report of their own yet: the service answers for a unit or the hospital.
  if (role !== "TENANT_ADMIN" && role !== "CLINIC_MANAGER") return <Navigate to="/console" replace />;
  return <ReportPage me={state.me} admin={role === "TENANT_ADMIN"} />;
}

function ReportPage({ me, admin }: { me: Me; admin: boolean }) {
  const { t, i18n } = useTranslation("reports");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const tier = useTier();
  const wide = tier === "desktop";
  const { state: directory } = useStaffData();
  const clinics = directory.status === "ready" ? directory.data.clinics : [];
  const [params, setParams] = useSearchParams();

  const span = spanOf(params.get("period"));
  const asked = params.get("date");
  const now = today();
  // A date to come has no report; the service refuses it, so the address cannot ask for one.
  const date = startOf(asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked <= now ? asked : now, span);
  const compare = params.get("compare") === "1";
  const askedUnit = params.get("clinic");
  // A unit that is not there, from an old link, reads as every unit.
  const known = directory.status !== "ready" || clinics.some((c) => c.clinicId === askedUnit);
  const unitId = admin ? (known ? askedUnit : null) : (me.clinicId ?? null);
  const unitName = clinics.find((c) => c.clinicId === unitId)?.name;

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };
  const toDate = (to: string) => go({ date: startOf(to, span) === startOf(now, span) ? null : startOf(to, span) });
  const toUnit = (id: string | null) => go({ clinic: id, show: null });

  const { live, again } = useLive<Report>(admin || unitId ? reportPath(unitId, span, date, compare) : null, { every: REFRESH_MS });
  const report = live.status === "ready" ? live.data : null;
  const [choosing, setChoosing] = useState(false);
  const [first, setFirst] = useState<string | null>(null);
  // The hospital's first day stays known while the next period loads.
  if (report?.firstDay && report.firstDay !== first) setFirst(report.firstDay);

  const period = periodText(date, span, lng, t("to"));
  const empty = report !== null && !report.booked && !report.ledger?.entries && !report.queue?.tickets;
  // A tablet has room for one unit's attendance under its two charts.
  const together = tier === "tablet" && report !== null && !report.units;
  const tabs: Show[] = [
    ...(wide ? [] : (["charts"] as const)),
    ...(report?.units ? (["units"] as const) : []),
    ...(together ? [] : (["attendance"] as const)),
    ...(report?.queue ? (["queue"] as const) : []),
    "fees",
  ];
  const show = tabs.find((id) => id === params.get("show")) ?? tabs[0]!;

  const which = whichPeriod(date, span, now);
  const covers = unitId || !admin ? period : `${period}, ${t("every").toLowerCase()}`;
  const header = (
    <PageTop
      title={which === "older" ? t(`span.${span}`) : t(`${which}.${span}`)}
      wide
      under={
        <RippleButton
          className="top-when report-covers"
          aria-haspopup="dialog"
          aria-label={t("cover.open", { period: admin && unitName ? `${period}, ${unitName}` : covers })}
          onClick={() => setChoosing(true)}
        >
          <span>{admin && unitName ? `${period}, ${unitName}` : covers}</span>
          <Chevron />
        </RippleButton>
      }
      tools={
        <>
          <RippleButton
            className="top-button"
            aria-label={t("previous")}
            disabled={first !== null && date <= first}
            onClick={() => toDate(stepped(date, span, -1))}
          >
            <ChevronLeft size={22} />
          </RippleButton>
          <RippleButton
            className="top-button"
            aria-label={t("next")}
            disabled={stepped(date, span, 1) > now}
            onClick={() => toDate(stepped(date, span, 1))}
          >
            <ChevronRight size={22} />
          </RippleButton>
          {report && !empty && (
            <Downloads
              report={report}
              admin={admin}
              span={span}
              date={date}
              unit={unitId ? (unitName ?? report.clinicName ?? unitId) : null}
            />
          )}
        </>
      }
    />
  );

  const chooser = choosing && (
    <Sheet
      title={t("cover.title")}
      icon={Chart}
      focus="[role=radio][aria-checked=true]"
      onClose={() => setChoosing(false)}
      foot={<Go text={t("cover.done")} onClick={() => setChoosing(false)} />}
    >
      <div className="people-form report-choose">
        <Segments
          label={t("period")}
          value={span}
          options={SPANS.map((id) => ({ id, label: t(`span.${id}`) }))}
          onChange={(id) => go({ period: id === "week" ? null : id, date: asked && asked <= now ? asked : null })}
        />
        <DatePickerMenu
          value={date}
          label={t("pick", { period })}
          minDate={first ?? undefined}
          maxDate={now}
          compact={false}
          buttonClass="report-date"
          buttonLabel={period}
          onChange={toDate}
        />
        {admin && clinics.length > 0 && (
          <div className="field field-filled">
            <span className="field-label">{t("unit")}</span>
            <SelectMenu
              className="people-select"
              label={t("unit")}
              value={unitId ?? EVERY}
              width={320}
              searchable={clinics.length > 8}
              options={[{ id: EVERY, label: t("every") }, ...clinics.map((c) => ({ id: c.clinicId, label: c.name }))]}
              onChange={(id) => toUnit(id === EVERY ? null : id)}
            />
          </div>
        )}
        <div className="report-beside">
          <span>
            <b>{t(`compare.${span}`)}</b>
            <span>{t("compare.note")}</span>
          </span>
          <Switch label={t(`compare.${span}`)} checked={compare} onChange={(on) => go({ compare: on ? "1" : null })} />
        </div>
      </div>
    </Sheet>
  );

  const root = `desk unit report${admin ? " hospital" : ""}`;
  if (!admin && !unitId)
    return (
      <div className={root}>
        <PageTop title={t("title")} />
        <div>
          <EmptyState icon={Building} title={t("noUnit.title")} body={t("noUnit.body")} />
        </div>
      </div>
    );

  const charts = report && (
    <>
      <Result report={report} />
      {report.comparison && <Compared comparison={report.comparison} span={span} />}
      <div className={`charts${report.units ? "" : " charts-two"}`}>
        <Endings report={report} />
        <Channels report={report} />
        {report.units && <UnitVolumes units={report.units} onPick={toUnit} />}
      </div>
    </>
  );

  return (
    <div className={root}>
      {header}
      {chooser}
      {live.status === "loading" && <LoadingPane label={t("loading")} />}
      {live.status === "failed" && (
        <div>
          <EmptyState icon={Chart} title={t("broken.title")} body={t("broken.body")}>
            <button type="button" className="account-change" onClick={again}>
              {t("broken.again")}
            </button>
          </EmptyState>
        </div>
      )}
      {report && empty && (
        <div className="report-none">
          <EmptyState icon={Chart} title={t("none.title", { period })} body={t("none.body")}>
            {(first === null ? report.firstDay !== null : date > first) && (
              <button type="button" className="account-change" onClick={() => toDate(stepped(date, span, -1))}>
                {t(`none.back.${span}`)}
              </button>
            )}
          </EmptyState>
          {report.comparison && report.comparison.counts.booked.before > 0 && <Compared comparison={report.comparison} span={span} />}
        </div>
      )}
      {report && !empty && (
        <div className="report-cols">
          {wide && <div className="report-main">{charts}</div>}
          <section className="report-side" aria-label={t(`tab.${show}`)}>
            <Tabs
              label={t("tabs")}
              options={tabs.map((id) => ({ id, label: t(`tab.${id}`) }))}
              value={show}
              onChange={(id) => go({ show: id === tabs[0] ? null : id })}
            />
            <div className="report-panel" key={show}>
              {show === "charts" && charts}
              {show === "charts" && together && <Attendance report={report} />}
              {show === "units" && <UnitCards units={report.units ?? []} onPick={toUnit} />}
              {show === "attendance" && <Attendance report={report} />}
              {show === "queue" && report.queue && <Queue queue={report.queue} />}
              {show === "fees" && <Ledger ledger={report.ledger} />}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

const FILE_TITLE: Record<Span, string> = { day: "Daily report", week: "Weekly report", month: "Monthly report", year: "Annual report" };

function Downloads({ report, admin, span, date, unit }: { report: Report; admin: boolean; span: Span; date: string; unit: string | null }) {
  const { t } = useTranslation("reports");
  // The files are documents in English, whatever the screen's language, and always name the year.
  const words = periodText(date, span, "en", "to");
  const context = {
    title: FILE_TITLE[span],
    period: /\d{4}/.test(words) ? words : `${words} ${date.slice(0, 4)}`,
    unit: unit ?? "All hospital units",
    hospital: TENANT.name,
  };
  return (
    <ReportDownload
      admin={admin}
      formats={[
        { id: "pdf", label: "PDF", hint: t("file.pdf"), pick: () => void exportReportPdf(report, context) },
        { id: "xlsx", label: "Excel", hint: t("file.xlsx"), pick: () => void exportReportExcel(report, context) },
        { id: "csv", label: "CSV", hint: t("file.csv"), pick: () => exportReportCsv(report, context) },
      ]}
    />
  );
}
