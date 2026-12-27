/**
 * What patients say of their visits (FR-DIR-09, ADR 0041), as each reader may
 * see it: a doctor their own averages and comments, with nothing that says who
 * or when; a unit's manager the unit's averages and its concerns; the
 * administrator all of it.
 *
 * No average is shown before enough people answered, for anybody, and doctors
 * and units are listed by name: nothing here ranks anyone. A concern is the
 * one thing that names a visit, so that somebody can look into it.
 */

import { type CSSProperties, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import { api, ApiError } from "../api/client";
import { useSession } from "../auth/session";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { CheckMark, Star } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PageTop } from "../components/PageTop";
import { SelectMenu } from "../components/Pickers";
import { failureText } from "../components/refusals";
import { Tabs } from "../components/Tabs";
import { useTier } from "../layout/fit";
import { clock } from "../patient/data";
import { roleOf, today, useStaffData } from "./data";
import { intlOf } from "./reportView";
import { useLive } from "./useLive";

const SCORES = ["waitingScore", "clarityScore", "respectScore"] as const;
const PERIODS = ["30", "90", "365"] as const;
type Period = (typeof PERIODS)[number];
/** Answers come in slowly. */
const REFRESH_MS = 5 * 60_000;
/** The day some days back; Cameroon has no summer time to trip over. */
const daysAgo = (days: number) => clock.isoDate(new Date(Date.now() - days * 86_400_000));

type Figures = Record<(typeof SCORES)[number], number | null> & {
  answers: number;
  enough: boolean;
  wouldReturnPercent: number | null;
};
interface Concern {
  appointmentId: string;
  reference: string | null;
  visitDay: string;
  clinicId: string | null;
  clinicianProfileId: string | null;
  comment: string | null;
  handledAt: string | null;
}
export interface FeedbackRead {
  scope: "own" | "clinic" | "tenant";
  on: boolean;
  least: number;
  total: Figures;
  comments?: string[];
  clinicians?: (Figures & { clinicianProfileId: string; name: string | null })[];
  units?: (Figures & { clinicId: string; name: string | null })[];
  concerns?: Concern[];
}
type Show = "concerns" | "doctors" | "units" | "comments";

export function Feedback() {
  const { state } = useSession();
  if (state.status !== "signed-in") return null;
  const role = roleOf(state.me);
  if (role === "RECEPTIONIST" || !state.me.qualityProgramme) return <Navigate to="/console" replace />;
  return <FeedbackPage admin={role === "TENANT_ADMIN"} />;
}

function FeedbackPage({ admin }: { admin: boolean }) {
  const { t, i18n } = useTranslation("feedbackPage");
  const wide = useTier() === "desktop";
  const [params, setParams] = useSearchParams();
  const period: Period = PERIODS.find((p) => p === params.get("days")) ?? "90";
  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(patch)) {
      if (value === null) next.delete(name);
      else next.set(name, value);
    }
    setParams(next, { replace: true });
  };
  const { live, again } = useLive<FeedbackRead>(`/feedback?from=${daysAgo(Number(period) - 1)}&to=${today()}`, { every: REFRESH_MS });
  const read = live.status === "ready" ? live.data : null;
  const score = new Intl.NumberFormat(intlOf(i18n.resolvedLanguage ?? i18n.language), { minimumFractionDigits: 1 });

  const waiting = read?.concerns?.filter((c) => !c.handledAt).length ?? 0;
  const tabs: { id: Show; label: string; count?: number }[] = read
    ? [
        ...(read.concerns ? [{ id: "concerns" as const, label: t("tab.concerns"), count: waiting }] : []),
        ...(read.clinicians ? [{ id: "doctors" as const, label: t("tab.doctors") }] : []),
        ...(read.units ? [{ id: "units" as const, label: t("tab.units") }] : []),
        ...(read.comments ? [{ id: "comments" as const, label: t("tab.comments") }] : []),
      ]
    : [];
  const show = tabs.find(({ id }) => id === params.get("show"))?.id ?? tabs[0]?.id;

  // A clinician reads only their own, so there is no order of names to explain.
  const note = read && <p className="feedback-note">{t(read.scope === "own" ? "noteOwn" : "note")}</p>;

  return (
    <div className={`desk unit report${admin ? " hospital" : ""}`}>
      <PageTop
        title={t("title")}
        wide
        under={
          <SelectMenu
            label={t("period.label")}
            value={period}
            width={220}
            options={PERIODS.map((id) => ({ id, label: t(`period.${id}`) }))}
            onChange={(id) => go({ days: id === "90" ? null : id })}
          />
        }
      />
      {live.status === "loading" && <LoadingPane label={t("loading")} />}
      {live.status === "failed" && (
        <div>
          <EmptyState icon={Star} title={t("broken.title")} body={t("broken.body")}>
            <button type="button" className="account-change" onClick={again}>
              {t("broken.again")}
            </button>
          </EmptyState>
        </div>
      )}
      {read && !read.total.answers && (
        <div className="report-none">
          <EmptyState icon={Star} title={t("none.title")} body={t(read.scope === "own" ? "none.own" : "none.body", { least: read.least })}>
            {period !== "365" && (
              <button type="button" className="account-change" onClick={() => go({ days: "365" })}>
                {t("none.year")}
              </button>
            )}
          </EmptyState>
        </div>
      )}
      {read && read.total.answers > 0 && (
        <div className="report-cols">
          <div className="report-main">
            <Result read={read} />
            {read.total.enough && <Averages total={read.total} score={(n) => score.format(n)} />}
            {wide && note}
          </div>
          <section className="report-side" aria-label={tabs.find(({ id }) => id === show)?.label}>
            {tabs.length > 1 ? (
              <Tabs label={t("tabs")} options={tabs} value={show!} onChange={(id) => go({ show: id === tabs[0]!.id ? null : id })} />
            ) : (
              <h2 className="feedback-head">{tabs[0]?.label}</h2>
            )}
            <div className="report-panel" key={show}>
              {show === "concerns" && <Concerns read={read} admin={admin} onHandled={again} />}
              {show === "doctors" && (
                <Rows
                  rows={(read.clinicians ?? []).map((c) => ({ ...c, id: c.clinicianProfileId, name: c.name ?? t("unknown") }))}
                  least={read.least}
                  score={(n) => score.format(n)}
                />
              )}
              {show === "units" && (
                <Rows
                  rows={(read.units ?? []).map((u) => ({ ...u, id: u.clinicId, name: u.name ?? t("unknown") }))}
                  least={read.least}
                  score={(n) => score.format(n)}
                />
              )}
              {show === "comments" && <Comments read={read} />}
            </div>
          </section>
          {wide || note}
        </div>
      )}
    </div>
  );
}

/** The page's one result: who would come back, or how many have answered so far. */
function Result({ read }: { read: FeedbackRead }) {
  const { t } = useTranslation("feedbackPage");
  const { answers, enough, wouldReturnPercent } = read.total;
  return (
    <section className="report-result" aria-label={t("statement")}>
      <p>
        <strong>{enough ? `${wouldReturnPercent}%` : answers}</strong>{" "}
        <span>{enough ? t("return", { count: answers }) : t("few", { count: answers, least: read.least })}</span>
      </p>
    </section>
  );
}

function Averages({ total, score }: { total: Figures; score: (n: number) => string }) {
  const { t } = useTranslation("feedbackPage");
  return (
    <section className="chart-card" aria-label={t("averages")}>
      <h3>{t("averages")}</h3>
      <p className="chart-said">{t("outOf")}</p>
      <dl className="feedback-scores">
        {SCORES.map((name, i) => (
          <div key={name}>
            <dt>{t(`score.${name}`)}</dt>
            <dd>{score(total[name] ?? 0)}</dd>
            <dd className="feedback-track" aria-hidden="true">
              <span style={{ width: `${((total[name] ?? 0) / 5) * 100}%`, "--i": i } as CSSProperties} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Doctors or units, by name: the figures of each, or how many answered while they are few. */
function Rows({ rows, least, score }: { rows: (Figures & { id: string; name: string })[]; least: number; score: (n: number) => string }) {
  const { t } = useTranslation("feedbackPage");
  return (
    <>
      {rows.map((row) => (
        <article key={row.id} className="feedback-card" aria-label={row.name}>
          <h3>{row.name}</h3>
          <p>
            {row.enough
              ? t("cardReturn", { count: row.answers, percent: row.wouldReturnPercent })
              : t("cardFew", { count: row.answers, least })}
          </p>
          {row.enough && (
            <dl className="feedback-small">
              {SCORES.map((name) => (
                <div key={name}>
                  <dt>{t(`short.${name}`)}</dt>
                  <dd>{score(row[name] ?? 0)}</dd>
                </div>
              ))}
            </dl>
          )}
        </article>
      ))}
    </>
  );
}

function Comments({ read }: { read: FeedbackRead }) {
  const { t } = useTranslation("feedbackPage");
  const said = read.comments ?? [];
  if (!said.length)
    return (
      <EmptyState
        icon={Star}
        title={t("comments.none")}
        body={t(read.total.enough || read.scope !== "own" ? "comments.noneBody" : "comments.waiting", { least: read.least })}
      />
    );
  return (
    <>
      {said.map((words, i) => (
        <blockquote key={i} className="feedback-card feedback-said">
          {words}
        </blockquote>
      ))}
      <p className="feedback-note">{t("comments.note")}</p>
    </>
  );
}

function Concerns({ read, admin, onHandled }: { read: FeedbackRead; admin: boolean; onHandled: () => void }) {
  const { t, i18n } = useTranslation("feedbackPage");
  const { t: tv } = useTranslation("visitPage");
  const { state } = useStaffData();
  const units = state.status === "ready" ? state.data.clinics : [];
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const day = (iso: string) =>
    new Intl.DateTimeFormat(intlOf(i18n.resolvedLanguage ?? i18n.language), {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(new Date(iso.length > 10 ? iso : `${iso}T12:00:00Z`));

  async function handled(id: string) {
    setBusy(id);
    setFailure(null);
    try {
      await api(`/feedback/${id}/handled`, { method: "POST" });
      navigator.vibrate?.(15);
      onHandled();
    } catch (caught) {
      // Somebody else looked into it first.
      if (caught instanceof ApiError && caught.status === 409) return onHandled();
      setFailure(failureText(tv, caught, tv("failed"), "staff"));
    } finally {
      setBusy(null);
    }
  }

  if (!read.concerns?.length) return <EmptyState icon={CheckMark} title={t("concerns.none")} body={t("concerns.noneBody")} />;
  return (
    <>
      {failure && <Notice tone="error">{failure}</Notice>}
      {read.concerns.map((c) => {
        const doctor = read.clinicians?.find((d) => d.clinicianProfileId === c.clinicianProfileId)?.name;
        const unit = admin ? units.find((u) => u.clinicId === c.clinicId)?.name : null;
        return (
          <article key={c.appointmentId} className="feedback-card" aria-label={c.reference ?? c.visitDay}>
            <h3>{c.comment}</h3>
            <p>{[day(c.visitDay), doctor, unit].filter(Boolean).join(", ")}</p>
            <div className="feedback-acts">
              <Link className="account-change" to={`/console/visits/${c.appointmentId}`}>
                {t("concerns.visit")}
              </Link>
              {c.handledAt ? (
                <span className="chip chip-confirmed">{t("concerns.done")}</span>
              ) : (
                <RippleButton className="account-change" disabled={busy !== null} onClick={() => void handled(c.appointmentId)}>
                  {t(busy === c.appointmentId ? "concerns.saving" : "concerns.do")}
                </RippleButton>
              )}
            </div>
          </article>
        );
      })}
    </>
  );
}
