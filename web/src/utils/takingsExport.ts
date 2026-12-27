/**
 * What was taken, as a file: PDF, Excel or CSV (ADR 0036), in the documents'
 * style (utils/export) and the reader's language. Cash and mobile money are
 * apart in the totals and on every line. A line names its visit by reference:
 * no file carries a patient's name (FR-MSR-03).
 */

import type { TFunction } from "i18next";

import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { moneyIn, sumOf, type Taken, type Takings, WAYS } from "../staff/paymentsView";
import { TENANT } from "../tenant";
import { saveCsv } from "./export/csv";
import type { Tone } from "./export/tokens";
import { fileName, madeAt } from "./export/tokens";

type Words = TFunction<["payments", "patient"]>;
interface Context {
  t: Words;
  lng: string;
  /** Whose money it is: a unit, or the hospital. */
  unit: string;
  unitOf: (clinicId: string | null) => string | null;
}

const TONE: Record<Taken["standing"], Tone> = { TAKEN: "ok", PAID_AGAIN: "bad", UNDONE: "wait", GIVEN_BACK: "wait" };

export const periodOf = ({ from, to }: Takings, lng: string) => {
  const day = (iso: string) => `${dayShort(`${iso}T12:00:00Z`, lng)} ${iso.slice(0, 4)}`;
  return from === to ? day(from) : `${day(from)} - ${day(to)}`;
};

/** The lines of the file, in the order of its columns. */
export function takingsRows(read: Takings, { t, lng, unitOf }: Context) {
  return read.payments.map((p) => ({
    day: dayShort(p.takenAt, lng),
    time: clock.time(p.takenAt),
    reference: p.visit.reference ?? "",
    unit: unitOf(p.visit.clinicId) ?? "",
    way: t(`way.${p.method}`),
    amount: p.amountMinor,
    currency: p.currency,
    by: p.takenBy ?? "",
    standing: t(`standing.${p.standing}`),
    tone: TONE[p.standing],
    reason: p.undoneReason ?? "",
  }));
}

/** Cash, mobile money, then both, for each currency. */
export function takingsTotals(read: Takings, t: Words) {
  return [...new Set(read.payments.map((p) => p.currency))].flatMap((currency) => [
    ...WAYS.map((way) => ({ label: t(`way.${way}`), currency, ...sumOf(read, currency, way) })),
    { label: t("taken.together"), currency, ...sumOf(read, currency) },
  ]);
}

export async function exportTakings(format: "pdf" | "xlsx" | "csv", read: Takings, context: Context) {
  const { t, lng, unit } = context;
  const period = periodOf(read, lng);
  const rows = takingsRows(read, context);
  const totals = takingsTotals(read, t);
  const name = fileName([t("file.title"), unit, period], format);
  const head = (["day", "time", "reference", "unit", "way", "amount", "currency", "by", "standing", "reason"] as const).map((id) =>
    t(`file.head.${id}`),
  );
  if (format === "csv") {
    saveCsv(
      head,
      rows.map((r) => [r.day, r.time, r.reference, r.unit, r.way, r.amount, r.currency, r.by, r.standing, r.reason]),
      name,
    );
    return;
  }
  const meta = [
    { label: t("file.hospital"), value: TENANT.name },
    { label: t("file.period"), value: period },
    { label: t("file.made"), value: madeAt() },
  ];
  if (format === "pdf") {
    const { AtriaPdf } = await import("./export/pdf");
    const pdf = await AtriaPdf.create(`ATR-PAY · ${t("file.title")}`);
    pdf.cover({ kicker: t("file.title"), title: unit, lede: t("file.lede"), meta });
    pdf.tiles(totals.map((s) => ({ label: s.label, value: moneyIn(s.amountMinor, s.currency, lng) })));
    pdf.heading("01", t("taken.totals"), t("file.totalsNote"));
    pdf.table(
      [
        { label: t("file.head.way"), width: 3 },
        { label: t("file.payments"), width: 1, align: "right" },
        { label: t("file.head.amount"), width: 1.5, align: "right" },
      ],
      totals.map((s) => [s.label, String(s.count), moneyIn(s.amountMinor, s.currency, lng)]),
    );
    pdf.heading("02", t("taken.list"), t("file.listNote"));
    pdf.table(
      [
        { label: t("file.head.day"), width: 1.5 },
        { label: t("file.head.time"), width: 0.9 },
        { label: t("file.head.reference"), width: 1.6 },
        { label: t("file.head.way"), width: 1.5 },
        { label: t("file.head.amount"), width: 1.4, align: "right" },
        { label: t("file.head.by"), width: 2 },
        { label: t("file.head.standing"), width: 1.6 },
      ],
      rows.map((r) => [r.day, r.time, r.reference, r.way, moneyIn(r.amount, r.currency, lng), r.by, { text: r.standing, tone: r.tone }]),
    );
    pdf.save(name);
    return;
  }
  const { AtriaWorkbook } = await import("./export/sheet");
  const book = await AtriaWorkbook.create({ kicker: t("file.title"), title: unit, code: `ATR-PAY · ${t("file.title")}`, meta });
  const summary = book.sheet(t("taken.totals"), [30, 16, 18, 14]);
  summary.heading("01", t("taken.totals"), t("file.totalsNote"));
  summary.table(
    [
      { label: t("file.head.way"), width: 30 },
      { label: t("file.payments"), width: 16, kind: "number" },
      { label: t("file.head.amount"), width: 18, kind: "number" },
      { label: t("file.head.currency"), width: 14 },
    ],
    totals.map((s) => [s.label, s.count, s.amountMinor, s.currency]),
    { filter: false },
  );
  const widths = [16, 10, 18, 26, 18, 14, 11, 26, 22, 40];
  const lines = book.sheet(t("taken.list"), widths);
  lines.heading("02", t("taken.list"), t("file.listNote"));
  lines.table(
    head.map((label, i) => ({ label, width: widths[i] ?? 16, ...(i === 5 ? { kind: "number" as const } : {}) })),
    rows.map((r) => [r.day, r.time, r.reference, r.unit, r.way, r.amount, r.currency, r.by, { text: r.standing, tone: r.tone }, r.reason]),
  );
  await book.save(name);
}
