/**
 * The audit log as a file: an Excel workbook with every column the log keeps,
 * or a PDF of what a person reads (FR-ADM-04). The server gives the headings
 * and the rows in words; every identifier is in the workbook, and the PDF
 * says so. Both are documents in English, whatever the screen's language.
 */

import type { SheetColumn } from "./export/sheet";
import { fileName, madeAt } from "./export/tokens";

export interface AuditFile {
  from: string;
  to: string;
  columns: string[];
  rows: string[][];
}

export interface AuditContext {
  hospital: string;
  /** A unit manager's unit, or the whole hospital. */
  unit: string;
}

/** What a person reads of an entry, with its share of the page's width. */
export const READ: [string, number][] = [
  ["When (hospital's clock)", 1.5],
  ["Who", 1.7],
  ["Role", 1.4],
  ["Action", 2.2],
  ["Reason", 2],
  ["Before and after", 2.6],
];

const WIDE = new Set(["Action", "Reason", "Before and after", "Device", "Patient IDs"]);
const isCode = (label: string) => /\bIDs?$|code$|address$|host$/.test(label);

export const auditPeriod = ({ from, to }: AuditFile) => (from === to ? from : `${from} to ${to}`);

export const auditName = (file: AuditFile, format: "pdf" | "xlsx") => fileName(["Audit log", auditPeriod(file)], format);

const KICKER = "Audit log";
const CODE = "ATR-AUD · Audit log";
const NOTE = "Each entry is kept as it was written. Making this file is itself an entry in the log.";

export async function exportAudit(format: "pdf" | "xlsx", file: AuditFile, { hospital, unit }: AuditContext) {
  const meta = [
    { label: "Hospital", value: hospital },
    { label: "Period", value: auditPeriod(file) },
    { label: "Made", value: madeAt() },
    { label: "Entries", value: new Intl.NumberFormat("en-GB").format(file.rows.length) },
  ];
  if (format === "pdf") {
    const { AtriaPdf } = await import("./export/pdf");
    const pdf = await AtriaPdf.create(CODE);
    pdf.cover({ kicker: KICKER, title: unit, lede: `${NOTE} The Excel file also holds every identifier.`, meta });
    pdf.heading("01", "Entries", "Newest first, on the hospital's own clock.");
    pdf.table(
      READ.map(([label, width]) => ({ label: label === "When (hospital's clock)" ? "When" : label, width })),
      file.rows.map((row) => READ.map(([label]) => row[file.columns.indexOf(label)] ?? "")),
    );
    pdf.save(auditName(file, format));
    return;
  }
  const { AtriaWorkbook } = await import("./export/sheet");
  const book = await AtriaWorkbook.create({ kicker: KICKER, title: unit, code: CODE, meta });
  const columns: SheetColumn[] = file.columns.map((label) => ({
    label,
    width: WIDE.has(label) ? 36 : 22,
    ...(isCode(label) ? { kind: "mono" as const } : {}),
  }));
  const sheet = book.sheet(
    KICKER,
    columns.map((c) => c.width),
  );
  sheet.heading("01", "Entries", NOTE);
  sheet.table(columns, file.rows);
  await book.save(auditName(file, format));
}
