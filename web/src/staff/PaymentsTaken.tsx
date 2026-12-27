/**
 * What was taken in a day or a week: cash at the desk and mobile money, apart
 * and together (ADR 0036). The totals leave out cash recorded by mistake and
 * a second payment that was given back, which stay on the list and say so.
 * The files carry the visit's reference, never the patient's name.
 */

import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { Me } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { Calendar, Wallet } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PageTop } from "../components/PageTop";
import { RowActions } from "../components/RowActions";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { TENANT } from "../tenant";
import { exportTakings } from "../utils/takingsExport";
import { isDate, roleOf, shiftDate, today, useStaffData } from "./data";
import { Broken, Pick, PickDay, Shown, Steps, useAddress } from "./logParts";
import { moneyIn, sumOf, type Taken, takenPath, type Takings, WAYS } from "./paymentsView";
import { ReportDownload } from "./ReportDownload";
import { Snackbar } from "./Snackbar";
import { useLive } from "./useLive";

const EVERY = "every";
/** A day, or that day and the six before it. */
const SPANS = ["1", "7"] as const;
/** Payments come in through the day. */
const LIVELY = { every: 60_000 };
const noonOf = (day: string) => `${day}T12:00:00Z`;

export function PaymentsTaken({ me, views }: { me: Me; views: ReactNode }) {
  const { t, i18n } = useTranslation(["payments", "patient"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const navigate = useNavigate();
  const { params, go } = useAddress();
  const { state: directory } = useStaffData();
  const [said, setSaid] = useState<string | null>(null);
  const admin = roleOf(me) === "TENANT_ADMIN";
  const units = directory.status === "ready" ? directory.data.clinics : [];
  const nameOf = (id: string | null) => units.find((c) => c.clinicId === id)?.name ?? null;

  const asked = params.get("day");
  const day = asked && isDate(asked) && asked < today() ? asked : today();
  const span = SPANS.find((id) => id === params.get("span")) ?? "1";
  const unit = admin ? params.get("unit") : null;
  const { live, again } = useLive<Takings>(takenPath(shiftDate(day, 1 - Number(span)), day, unit), LIVELY);
  const read = live.status === "ready" ? live.data : null;

  const dayWords = (of: string) =>
    of === today() ? t("taken.today") : of === shiftDate(today(), -1) ? t("taken.yesterday") : dayShort(noonOf(of), lng);
  const period = span === "1" ? dayWords(day) : t("taken.week", { day: dayWords(day) });
  const step = (by: 1 | -1) => {
    const to = shiftDate(day, by * Number(span));
    go({ day: to >= today() ? null : to });
  };
  const choices = (
    <>
      <PickDay
        value={day}
        last={today()}
        text={dayWords(day)}
        label={t("taken.day")}
        onPick={(to) => go({ day: to >= today() ? null : to })}
      />
      <Pick
        label={t("taken.span.label")}
        value={span}
        width={230}
        options={SPANS.map((id) => ({ id, label: t(`taken.span.${id}`) }))}
        onChange={(id) => go({ span: id === "1" ? null : id })}
      />
      {admin && (
        <Pick
          label={t("taken.unit")}
          value={unit ?? EVERY}
          width={280}
          options={[{ id: EVERY, label: t("taken.everyUnit") }, ...units.map((c) => ({ id: c.clinicId, label: c.name }))]}
          onChange={(id) => go({ unit: id === EVERY ? null : id })}
        />
      )}
    </>
  );

  const save = (format: "pdf" | "xlsx" | "csv") => {
    if (!read) return;
    const place = admin ? (nameOf(unit) ?? TENANT.name) : (nameOf(me.clinicId) ?? TENANT.name);
    exportTakings(format, read, { t, lng, unit: place, unitOf: nameOf }).catch(() => setSaid(t("file.failed")));
  };
  const files = !!read?.payments.length && (
    <ReportDownload
      admin={admin}
      formats={[
        { id: "pdf", label: "PDF", hint: t("file.pdf"), pick: () => save("pdf") },
        { id: "xlsx", label: "Excel", hint: t("file.xlsx"), pick: () => save("xlsx") },
        { id: "csv", label: "CSV", hint: t("file.csv"), pick: () => save("csv") },
      ]}
    />
  );

  return (
    <div className={`desk unit log${admin ? " hospital" : ""}`}>
      <PageTop
        title={t("title")}
        wide
        under={
          <Shown words={[period, admin && (nameOf(unit) ?? t("taken.everyUnit"))].filter(Boolean).join(", ")} icon={Calendar}>
            {choices}
          </Shown>
        }
        tools={
          <>
            {files}
            <Steps back={t(`taken.back.${span}`)} next={t(`taken.next.${span}`)} atEnd={day === today()} onStep={step} />
          </>
        }
      />
      {views}
      {live.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : !read ? (
        <Broken icon={Wallet} title={t("broken")} again={again} />
      ) : !read.payments.length ? (
        <EmptyState icon={Wallet} title={t("taken.none.title")} body={t("taken.none.body")}>
          {day !== today() && (
            <button type="button" className="account-change" onClick={() => go({ day: null })}>
              {t("taken.none.do")}
            </button>
          )}
        </EmptyState>
      ) : (
        <div className="pay-cols pay-taken">
          <Totals read={read} lng={lng} />
          <ul className="desk-cards" aria-label={t("taken.list")}>
            {read.payments.map((p) => (
              <Line
                key={p.paymentId}
                p={p}
                lng={lng}
                dated={span !== "1"}
                unit={admin && !unit ? nameOf(p.visit.clinicId) : null}
                open={navigate}
              />
            ))}
          </ul>
        </div>
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}

/** Cash, mobile money, and the two together, in each currency taken. */
function Totals({ read, lng }: { read: Takings; lng: string }) {
  const { t } = useTranslation("payments");
  const currencies = [...new Set(read.payments.map((p) => p.currency))];
  return (
    <section className="pay-ways pay-totals" aria-label={t("taken.totals")}>
      <h2>{t("taken.totals")}</h2>
      {currencies.map((currency) => (
        <dl key={currency}>
          {WAYS.map((way) => {
            const { count, amountMinor } = sumOf(read, currency, way);
            return (
              <div key={way}>
                <dt>{t(`way.${way}`)}</dt>
                <dd>
                  <b>{moneyIn(amountMinor, currency, lng)}</b>
                  <span>{t("taken.payments", { count })}</span>
                </dd>
              </div>
            );
          })}
          <div className="pay-all">
            <dt>{t("taken.together")}</dt>
            <dd>
              <b>{moneyIn(sumOf(read, currency).amountMinor, currency, lng)}</b>
              <span>{t("taken.payments", { count: sumOf(read, currency).count })}</span>
            </dd>
          </div>
        </dl>
      ))}
    </section>
  );
}

const TONE: Record<Taken["standing"], string | null> = {
  TAKEN: null,
  PAID_AGAIN: "pay-twice",
  UNDONE: "pay-open",
  GIVEN_BACK: "pay-open",
};

function Line({ p, lng, dated, unit, open }: { p: Taken; lng: string; dated: boolean; unit: string | null; open: (to: string) => void }) {
  const { t } = useTranslation(["payments", "patient"]);
  const name = [p.patient.givenName, p.patient.familyName].filter(Boolean).join(" ") || t("unknown");
  const tone = TONE[p.standing];
  const when = `${dated ? `${dayShort(p.takenAt, lng)}, ` : ""}${clock.time(p.takenAt)}`;
  return (
    <li className={`desk-card pay-one${p.standing === "UNDONE" || p.standing === "GIVEN_BACK" ? " pay-off" : ""}`}>
      <span className="pay-who">
        <b>{name}</b>
        <span>
          <strong className="pay-sum">{moneyIn(p.amountMinor, p.currency, lng)}</strong>, {t(`way.${p.method}`)}
          {tone && (
            <>
              , <strong className={tone}>{t(`standing.${p.standing}`)}</strong>
            </>
          )}
        </span>
        <span>{p.method === "CASH" && p.takenBy ? t("taken.by", { name: p.takenBy, when }) : when}</span>
        {p.payerPhone && <span>{t("from", { number: p.payerPhone })}</span>}
        {p.undoneAt && (
          <span className="pay-why">
            {t(p.undoneBy ? "taken.undoneBy" : "taken.undone", { name: p.undoneBy, time: clock.time(p.undoneAt), reason: p.undoneReason })}
          </span>
        )}
        {unit && <span>{unit}</span>}
      </span>
      <RowActions
        label={t("more", { name })}
        title={name}
        actions={[
          {
            key: "visit",
            label: p.visit.startAt
              ? t("visit", { day: dayShort(p.visit.startAt, lng), time: clock.time(p.visit.startAt) })
              : t("visitPlain"),
            icon: Calendar,
            pick: () => open(`/console/visits/${encodeURIComponent(p.visit.appointmentId)}`),
          },
        ]}
      />
    </li>
  );
}
