/**
 * The report as a file (2026-10-07): the same figures in the page's words in
 * every format, and the workbook set in the documents' style.
 */

import ExcelJS from "exceljs";

import { AtriaWorkbook } from "./export/sheet";
import { INK } from "./export/tokens";
import { type ReportFigures, reportTables, spanText } from "./reportExport";

const WEEK: ReportFigures = {
  booked: 5,
  attended: 0,
  noShow: 3,
  cancelled: 1,
  lateCancelled: 1,
  byChannel: [{ channel: "WALK_IN", booked: 5, attended: 0, noShow: 3, attendance: 0 }],
  byBookedBy: [{ bookedBy: "RECEPTIONIST", booked: 2, attended: 0, noShow: 1, attendance: 0 }],
  byReminder: [{ reminder: "NOT_SENT", booked: 4, attended: 0, noShow: 2, attendance: 0 }],
  ledger: {
    entries: 5,
    currency: "XAF",
    byEntitlement: [{ entitlement: "NONE", entries: 3, amountMinor: 4500 }],
    byBand: [{ practice: "General consultation", entries: 5, amountMinor: 7500 }],
  },
};

describe("the tables of a report", () => {
  it("say what the page says, never a code", () => {
    const text = JSON.stringify(reportTables(WEEK));
    for (const words of ["At the desk", "No reminder", "A receptionist", "No refund"]) expect(text).toContain(words);
    expect(text).not.toMatch(/WALK_IN|NOT_SENT|"NONE"/);
  });
});

describe("each unit in the export (FR-ADM-05)", () => {
  it("gives the late cancellations beside all of them", () => {
    const unit = {
      clinicId: "c-1",
      clinicName: "Medical",
      booked: 9,
      attended: 4,
      noShow: 1,
      cancelled: 3,
      lateCancelled: 2,
      attendance: 0.8,
    };
    const { units } = reportTables({ ...WEEK, units: [unit] } as unknown as ReportFigures);
    expect(units).toEqual([["Medical", 9, 4, 1, 3, 2, 0.8]]);
  });
});

describe("outcome shares (audit F18)", () => {
  it("names the share of booked and of closed apart, and counts open visits", () => {
    const { outcomes } = reportTables({ ...WEEK, booked: 10, attended: 4, noShow: 2, cancelled: 1, lateCancelled: 1 });
    expect(outcomes.find((r) => r[0] === "Attended")).toEqual(["Attended", 4, "40%", "50%"]);
    expect(outcomes.find((r) => r[0] === "Still open")?.[1]).toBe(2);
  });
});

describe("comparison in the export", () => {
  const compared: ReportFigures = {
    ...WEEK,
    comparison: {
      from: "2026-09-14",
      to: "2026-09-20",
      counts: {
        booked: { before: 8, after: 10, change: 2 },
        attended: { before: 5, after: 6, change: 1 },
        noShow: { before: 3, after: 2, change: -1 },
        cancelled: { before: 1, after: 1, change: 0 },
        lateCancelled: { before: 0, after: 1, change: 1 },
      },
      attendance: { before: 0.625, after: 0.75, points: 12.5 },
    },
  };

  it("adds the earlier period in the page's words", () => {
    const rows = reportTables(compared).comparison;
    expect(rows.find((r) => r[0] === "Booked")).toEqual(["Booked", 8, 10, "up 2"]);
    expect(rows.find((r) => r[0] === "No-show")).toEqual(["No-show", 3, 2, "down 1"]);
    expect(rows.find((r) => r[0] === "Attendance")).toEqual(["Attendance", "63%", "75%", "up 12.5 points"]);
  });

  it("adds nothing without a comparison", () => {
    expect(reportTables(WEEK).comparison).toEqual([]);
  });
});

describe("spanText", () => {
  it("reads minutes below an hour, then hours and minutes", () => {
    expect([spanText(0), spanText(38.4), spanText(59.6), spanText(60), spanText(125)]).toEqual([
      "0 min",
      "38 min",
      "1 h 00 min",
      "1 h 00 min",
      "2 h 05 min",
    ]);
    expect(spanText(null)).toBe("Not available here");
  });
});

describe("the queue in the files", () => {
  it("adds the queue rows in the page's words", () => {
    const queue = {
      tickets: 20,
      seen: 16,
      byChannel: { ONLINE: 12, WALK_IN: 8 },
      medianWaitMinutes: 38,
      medianConsultationMinutes: 24,
      arrivedInWindow: 10,
      promiseBreached: 3,
      medianBreachMinutes: 14,
      longestBreachMinutes: 72,
      bypassed: 2,
      urgent: 1,
      late: 2,
      doctorIdleWhileWaitingMinutes: 55,
    };
    const rows = reportTables({ ...WEEK, queue }).queue;
    expect(rows.find((r) => r[0] === "Typical wait after arriving")?.[1]).toBe("38 min");
    expect(rows.find((r) => r[0] === "Taken online booking")?.[1]).toBe("12");
    expect(reportTables(WEEK).queue).toEqual([]);
  });
});

describe("AtriaWorkbook", () => {
  it("sets a sheet in the documents' style: brand banner, details, tinted small-caps head, frozen", async () => {
    const book = await AtriaWorkbook.create({
      kicker: "Weekly report",
      title: "General Outpatient Department",
      code: "ATR-RPT · Weekly report",
      meta: [{ label: "Hospital", value: "Demonstration Hospital" }],
    });
    const page = book.sheet("Summary", [30, 12]);
    page.heading("01", "How visits ended");
    const head = page.table(
      [
        { label: "Figure", width: 30 },
        { label: "Value", width: 12, kind: "number" },
      ],
      [["Booked", 5]],
    );
    page.freezeAbove(head);
    const read = new ExcelJS.Workbook();
    await read.xlsx.load(await book.bytes());
    const sheet = read.getWorksheet("Summary")!;
    const banner = sheet.getCell("B2");
    const words = (banner.value as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join("");
    expect(words).toContain("ATRIA");
    expect(words).toContain("General Outpatient Department");
    expect((banner.fill as ExcelJS.FillPattern).fgColor?.argb).toBe(`FF${INK.p800.slice(1)}`);
    const details = (sheet.getCell("B5").value as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join("");
    expect(details).toContain("Demonstration Hospital");
    const label = sheet.getCell(head, 2);
    expect(label.value).toBe("FIGURE");
    expect((label.fill as ExcelJS.FillPattern).fgColor?.argb).toBe(`FF${INK.tint.slice(1)}`);
    expect(sheet.getCell(head + 1, 3).value).toBe(5);
    expect(sheet.views[0]).toMatchObject({ state: "frozen", ySplit: head, showGridLines: false });
    expect(sheet.headerFooter.oddFooter).toContain("ATR-RPT");
  });
});
