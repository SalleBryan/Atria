/** A person's copy of their data (FR-PRV-03, ADR 0042): all of it, in words, and what is left out. */

import ExcelJS from "exceljs";

import i18n from "../i18n";
import { dataTables, type MyData, saveMyData } from "./myDataExport";
import * as tokens from "./export/tokens";

const COPY: MyData = {
  format: "atria.my-data.v1",
  madeAt: "2026-12-27T09:05:00Z",
  hospital: "Demonstration Hospital",
  timeZone: "Africa/Douala",
  person: { givenName: "Junior", familyName: "Ngo", dateOfBirth: "2015-05-03", phoneE164: null, email: null, preferredLanguage: "fr" },
  patient: {
    patientNumber: "DEM-1",
    source: "GUARDIAN",
    createdAt: "2026-10-02T09:00:00Z",
    guardian: { givenName: "Amina", familyName: "Ngo", relation: "PARENT" },
  },
  visits: [
    {
      appointmentId: "a-1",
      reference: "APT-1",
      startAt: "2026-12-29T09:00:00Z",
      state: "PATIENT_CANCELLED",
      type: "First consultation",
      unit: "Paediatrics Unit",
      clinician: "Esther Mbarga",
      feeRecord: { amountMinor: 10000, currency: "XAF", outcome: "CANCELLED_IN_WINDOW" },
      answersBefore: { answers: [{ question: "Any allergy?", answer: false }] },
      feedback: { waitingScore: 4, clarityScore: 5, respectScore: 5, wouldReturn: true, comment: "Kind" },
      history: [{ kind: "BOOKED", occurredAt: "2026-12-21T08:00:00Z", byYou: true, reason: null }],
    },
  ],
  messages: [
    {
      appointmentId: "a-1",
      kind: "A_NEW_KIND",
      channel: "SMS",
      sentTo: "+237600000001",
      deliveryState: "DELIVERED",
      at: "2026-12-21T08:01:00Z",
    },
  ],
  consents: [{ purpose: "TERMS", version: "0.2", grantedAt: "2026-10-02T09:00:00Z", byGuardian: true }],
  leftOut: ["REFERRAL_NOTES"],
};
const t = i18n.getFixedT("en", ["myData", "home", "visitPage", "feedback"]);

test("each part says what is held, in words, on the hospital's clock", () => {
  const read = dataTables(COPY, { t, lng: "en" });
  expect(read.details).toContainEqual(["Guardian", "Amina Ngo (parent)"]);
  expect(read.details).toContainEqual(["Language of messages", "French"]);
  // What is not held has no empty line of its own.
  expect(read.details.map(([what]) => what)).not.toContain("Email");
  expect(read.visits).toEqual([["APT-1", "Tue 29 Dec 2026, 10:00", "First consultation", "Esther Mbarga, Paediatrics Unit", "Cancelled"]]);
  expect(read.beside).toEqual([
    ["APT-1", "Fee", "10,000\u00a0XAF"],
    ["APT-1", "How it ended", "Cancelled in time"],
    ["APT-1", "Any allergy?", "No"],
    ["APT-1", "The wait", "4 of 5"],
    ["APT-1", "How clearly things were explained", "5 of 5"],
    ["APT-1", "The respect you were shown", "5 of 5"],
    ["APT-1", "Would you come back?", "Yes"],
    ["APT-1", "Your comment", "Kind"],
  ]);
  expect(read.history).toEqual([["APT-1", "Mon 21 Dec 2026, 09:00", "Booked by you", ""]]);
  expect(read.leftOut).toEqual(["Notes one doctor wrote to another when referring you."]);
});

test("a kind of message with no words yet is still told, by its name", () => {
  const [row] = dataTables(COPY, { t, lng: "en" }).messages;
  expect(row).toEqual(["APT-1", "Mon 21 Dec 2026, 09:01", "A_NEW_KIND", "Text, +237600000001", "Delivered"]);
});

test("the workbook holds the same tables, a sheet each, and what was left out", async () => {
  const save = vi.spyOn(tokens, "saveFile").mockImplementation(() => undefined);
  await saveMyData("xlsx", COPY, { t, lng: "en" });
  const [blob, name] = save.mock.calls[0]!;
  expect(name).toBe("Atria Copy of my data Junior Ngo 2026-12-27.xlsx");
  const bytes = await new Promise<ArrayBuffer>((done) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const words = (sheet: string) => {
    const said: string[] = [];
    book.getWorksheet(sheet)!.eachRow((row) => row.eachCell((cell) => said.push(cell.text)));
    return said;
  };
  expect(book.worksheets.map((sheet) => sheet.name)).toEqual([
    "Your details",
    "Your visits",
    "Kept with your visits",
    "What happened to each visit",
    "Messages about your visits",
    "What you agreed to",
    "What is not in this copy",
  ]);
  expect(words("Your details")).toEqual(expect.arrayContaining(["Guardian", "Amina Ngo (parent)"]));
  expect(words("Kept with your visits")).toContain("Kind");
  expect(words("What is not in this copy")).toContain("Notes one doctor wrote to another when referring you.");
});

test("what was said at the desk is told as it was, a no included", () => {
  const consents = [
    { purpose: "BOOKING", method: "DESK_SPOKEN", version: "0.1", grantedAt: "2026-12-27T09:00:00Z", byGuardian: false },
    { purpose: "BOOKING", method: "GUARDIAN_LINK", version: null, grantedAt: "2026-12-27T09:00:00Z", byGuardian: true },
  ];
  const patient = { ...COPY.patient, privacyNotice: { answer: "REFUSED", at: "2026-12-27T09:00:00Z" } };
  const read = dataTables({ ...COPY, patient, consents }, { t, lng: "en" });
  expect(read.details).toContainEqual(["Privacy notice at the desk", "Did not agree, Sun 27 Dec 2026, 10:00"]);
  expect(read.consents.map(([what, , by]) => [what, by])).toEqual([
    ["Keeping details to book visits 0.1", "The patient"],
    ["A guardian booking for a child", "A guardian"],
  ]);
});
