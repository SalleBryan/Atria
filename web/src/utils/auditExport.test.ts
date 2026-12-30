/** The audit log's files (FR-ADM-04): what the PDF reads, and what a file is called. */

import { type AuditFile, auditName, auditPeriod, READ } from "./auditExport";

const WEEK: AuditFile = { from: "2026-12-01", to: "2026-12-07", columns: [], rows: [] };

describe("the audit log as a file", () => {
  it("is named for its days, as Excel or PDF", () => {
    expect(auditName(WEEK, "xlsx")).toBe("Atria Audit log 2026-12-01 to 2026-12-07.xlsx");
    expect(auditPeriod({ ...WEEK, to: WEEK.from })).toBe("2026-12-01");
  });

  it("reads who did what, when and why, and leaves the identifiers to the workbook", () => {
    expect(READ.map(([label]) => label)).toEqual(["When (hospital's clock)", "Who", "Role", "Action", "Reason", "Before and after"]);
  });
});
