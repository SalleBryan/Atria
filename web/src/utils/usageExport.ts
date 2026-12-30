/**
 * The month's message usage as a file (ADR 0031): how many went out, by unit,
 * kind, channel and what became of them. Counts only, never a charge.
 */

import { fileName, madeAt } from "./export/tokens";

export interface UsageFile {
  hospital: string;
  title: string;
  month: string;
  total: number;
  basis: string;
  labels: { hospital: string; month: string; made: string; total: string };
  head: [string, string, string, string, string];
  rows: [string, string, string, string, number][];
}

export async function exportUsage(format: "pdf" | "xlsx", file: UsageFile) {
  const count = (n: number) => new Intl.NumberFormat("en-GB").format(n);
  const name = fileName([file.hospital, file.title, file.month], format);
  const code = `ATR-MSG · ${file.title}`;
  const meta = [
    { label: file.labels.hospital, value: file.hospital },
    { label: file.labels.month, value: file.month },
    { label: file.labels.made, value: madeAt() },
    { label: file.labels.total, value: count(file.total) },
  ];
  if (format === "pdf") {
    const { AtriaPdf } = await import("./export/pdf");
    const pdf = await AtriaPdf.create(code);
    pdf.cover({ kicker: file.title, title: file.month, lede: file.basis, meta });
    pdf.heading("01", file.title);
    pdf.table(
      file.head.map((label, i) => ({ label, width: [2.4, 2.4, 1.2, 1.6, 1.1][i]!, ...(i === 4 ? { align: "right" as const } : {}) })),
      file.rows.map((row) => row.map((cell) => (typeof cell === "number" ? count(cell) : cell))),
    );
    pdf.save(name);
    return;
  }
  const { AtriaWorkbook } = await import("./export/sheet");
  const book = await AtriaWorkbook.create({ kicker: file.title, title: file.month, code, meta });
  const widths = [32, 32, 16, 24, 14];
  const sheet = book.sheet(file.title, widths);
  sheet.heading("01", file.title, file.basis);
  sheet.table(
    file.head.map((label, i) => ({ label, width: widths[i]!, ...(i === 4 ? { kind: "number" as const } : {}) })),
    file.rows,
  );
  await book.save(name);
}
