/** What was taken, as a file (ADR 0036): both ways apart, and no patient's name (FR-MSR-03). */

import i18n from "../i18n";
import type { Taken, Takings } from "../staff/paymentsView";
import { periodOf, takingsRows, takingsTotals } from "./takingsExport";

const paid = (over: Partial<Taken>): Taken => ({
  paymentId: "t-1",
  method: "CASH",
  standing: "TAKEN",
  amountMinor: 5000,
  currency: "XAF",
  takenAt: "2026-12-26T09:05:00Z",
  takenBy: "Mireille Ekane",
  payerPhone: null,
  undoneAt: null,
  undoneBy: null,
  undoneReason: null,
  visit: { appointmentId: "a-1", reference: "APT-1", startAt: null, clinicId: "u-med", patientProfileId: "pp-1" },
  patient: { givenName: "Amina", familyName: "Ngo" },
  ...over,
});
const READ: Takings = {
  from: "2026-12-20",
  to: "2026-12-26",
  clinicId: null,
  payments: [
    paid({}),
    paid({ paymentId: "t-2", method: "MOBILE_MONEY", amountMinor: 2000, takenBy: null }),
    paid({ paymentId: "t-3", standing: "UNDONE", undoneReason: "Wrong patient" }),
  ],
  totals: [
    { method: "CASH", currency: "XAF", count: 1, amountMinor: 5000 },
    { method: "MOBILE_MONEY", currency: "XAF", count: 1, amountMinor: 2000 },
  ],
};
const t = i18n.getFixedT("en", ["payments", "patient"]);
const context = { t, lng: "en", unit: "Hospital", unitOf: (id: string | null) => (id === "u-med" ? "Medical Unit" : null) };

test("each line names the visit and never the patient", () => {
  const rows = takingsRows(READ, context);
  expect(rows.map((r) => [r.reference, r.unit, r.way, r.amount, r.by, r.standing, r.reason])).toEqual([
    ["APT-1", "Medical Unit", "Cash", 5000, "Mireille Ekane", "Taken", ""],
    ["APT-1", "Medical Unit", "Mobile money", 2000, "", "Taken", ""],
    ["APT-1", "Medical Unit", "Cash", 5000, "Mireille Ekane", "Recorded by mistake", "Wrong patient"],
  ]);
  expect(JSON.stringify(rows)).not.toContain("Amina");
});

test("the totals are the ones the page shows", () => {
  expect(takingsTotals(READ, t).map((s) => [s.label, s.count, s.amountMinor])).toEqual([
    ["Cash", 1, 5000],
    ["Mobile money", 1, 2000],
    ["Together", 2, 7000],
  ]);
});

test("the period is one day, or the first and the last", () => {
  expect(periodOf({ ...READ, from: "2026-12-26" }, "en")).toMatch(/26.*2026$/);
  expect(periodOf(READ, "en")).toMatch(/20.* - .*26.*2026$/);
});
