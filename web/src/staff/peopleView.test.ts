import type { Appointment } from "../patient/data";
import { signInsOf, visitsOf, yearsOld } from "./peopleView";

const NOW = Date.parse("2026-12-24T10:00:00Z");
const visit = (id: string, state: string, startAt: string, endAt: string) =>
  ({ appointmentId: id, state, startAt, endAt }) as unknown as Appointment;
const ids = (of: Appointment[]) => of.map((v) => v.appointmentId);

describe("a patient's visits", () => {
  it("are coming while they still hold their time, the nearest first", () => {
    const { coming, history } = visitsOf(
      [
        visit("next-week", "BOOKED", "2026-12-31T09:00:00Z", "2026-12-31T09:30:00Z"),
        visit("tomorrow", "CONFIRMED", "2026-12-25T09:00:00Z", "2026-12-25T09:30:00Z"),
        visit("cancelled", "PATIENT_CANCELLED", "2026-12-26T09:00:00Z", "2026-12-26T09:30:00Z"),
        visit("attended", "COMPLETED", "2026-12-01T09:00:00Z", "2026-12-01T09:30:00Z"),
      ],
      NOW,
    );
    expect(ids(coming)).toEqual(["tomorrow", "next-week"]);
    expect(ids(history)).toEqual(["cancelled", "attended"]);
  });

  it("are coming while the patient is here, however late it runs", () => {
    const { coming, history } = visitsOf(
      [
        visit("here", "ARRIVED", "2026-12-24T08:00:00Z", "2026-12-24T08:30:00Z"),
        visit("unrecorded", "BOOKED", "2026-12-24T08:00:00Z", "2026-12-24T08:30:00Z"),
      ],
      NOW,
    );
    expect(ids(coming)).toEqual(["here"]);
    expect(ids(history)).toEqual(["unrecorded"]);
  });
});

describe("who can sign in", () => {
  it("counts accounts in use and those still waiting, never the suspended or deleted", () => {
    expect(signInsOf({ active: 20, awaiting: 4, suspended: 1, deleted: 2 })).toEqual({ able: 24, awaiting: 4 });
    expect(signInsOf({})).toEqual({ able: 0, awaiting: 0 });
  });
});

describe("age", () => {
  it("turns on the birthday itself", () => {
    expect(yearsOld("1990-12-24", new Date("2026-12-24T12:00:00Z"))).toBe(36);
    expect(yearsOld("1990-12-25", new Date("2026-12-24T12:00:00Z"))).toBe(35);
    expect(yearsOld(null)).toBeNull();
  });
});
