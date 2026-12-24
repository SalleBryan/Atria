import type { Appointment, Clinic, Clinician } from "../patient/data";
import { daysOf, hoursOf, loadsOf, placeDay, toneOf } from "./weekRules";

const MONDAY = "2026-09-21";
const HOURS = Object.fromEntries([0, 1, 2, 3, 4].map((d) => [String(d), { start: "08:00", end: "16:00" }]));
const UNIT = { clinicId: "u-1", name: "Medical", openingHours: HOURS } as unknown as Clinic;

let n = 0;
function visit(time: string, minutes = 30, extra: Partial<Appointment> = {}, day = MONDAY): Appointment {
  const start = Date.parse(`${day}T${time}:00+01:00`);
  n += 1;
  return {
    appointmentId: `a-${n}`,
    clinicId: "u-1",
    clinicianProfileId: "s-1",
    startAt: new Date(start).toISOString(),
    endAt: new Date(start + minutes * 60000).toISOString(),
    state: "BOOKED",
    ...extra,
  } as Appointment;
}
const person = (id: string, clinicId: string | null = "u-1") =>
  ({ clinicianProfileId: id, clinicId, givenName: null, familyName: id }) as unknown as Clinician;
const named = (c: Clinician) => c.familyName ?? "";

describe("The days of the week", () => {
  it("leaves Sunday out until it is needed", () => {
    expect(daysOf(MONDAY, [], [UNIT], MONDAY)).toHaveLength(6);
    expect(daysOf(MONDAY, [visit("09:00", 30, {}, "2026-09-27")], [UNIT], MONDAY)).toHaveLength(7);
    expect(daysOf(MONDAY, [], [UNIT], "2026-09-27")).toHaveLength(7);
    expect(daysOf(MONDAY, [], [{ ...UNIT, openingHours: { "6": { start: "08:00", end: "12:00" } } }], MONDAY)).toHaveLength(7);
  });
});

describe("The hours of the calendar", () => {
  it("spans the opening hours, and any visit outside them", () => {
    expect(hoursOf([UNIT], [])).toEqual({ from: 8, to: 16 });
    expect(hoursOf([UNIT], [visit("06:40"), visit("16:50", 30)])).toEqual({ from: 6, to: 18 });
  });
  it("has usual hours for units that have not said theirs", () => {
    expect(hoursOf([], [])).toEqual({ from: 8, to: 17 });
  });
});

describe("Visits side by side", () => {
  it("gives one alone the whole column, and two at once half each", () => {
    const { placed, rest } = placeDay([visit("08:00"), visit("09:00"), visit("09:10")], 3, 20);
    expect(placed.map(({ lane, of }) => [lane, of])).toEqual([
      [0, 1],
      [0, 2],
      [1, 2],
    ]);
    expect(rest).toEqual([]);
  });

  it("keeps apart two short visits that would be drawn over each other", () => {
    const pair = [visit("09:00", 10), visit("09:10", 10)];
    expect(placeDay(pair, 3, 10).placed.map((p) => p.of)).toEqual([1, 1]);
    expect(placeDay(pair, 3, 30).placed.map((p) => p.of)).toEqual([2, 2]);
  });

  it("counts what does not fit, hour by hour, and loses nobody", () => {
    const busy = [visit("09:00", 90), visit("09:00", 90), visit("09:10"), visit("09:20"), visit("10:00"), visit("10:10")];
    const { placed, rest } = placeDay(busy, 2, 20);
    expect(placed).toHaveLength(1);
    expect(rest.map(({ count, from, to }) => [count, from, to])).toEqual([
      [3, 540, 600],
      [2, 600, 640],
    ]);
    expect(placed.length + rest.reduce((sum, r) => sum + r.count, 0)).toBe(busy.length);
  });
});

describe("How full a week is", () => {
  it("measures booked minutes against the unit's opening hours, cancelled visits left out", () => {
    const visits = [visit("09:00", 240), visit("14:00", 60, { state: "CLINIC_CANCELLED" })];
    const [load] = loadsOf([person("s-1")], visits, [UNIT], MONDAY, named);
    // Five days of eight hours is 2,400 minutes.
    expect(load).toMatchObject({ visits: 1, minutes: 240, share: 0.1 });
  });
  it("puts the fullest first, then goes by name", () => {
    const visits = [visit("09:00", 30, { clinicianProfileId: "c" })];
    expect(loadsOf([person("b"), person("a"), person("c")], visits, [UNIT], MONDAY, named).map((l) => l.clinician.familyName)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });
  it("gives no share where the hours are not known, and uses the visits' unit for someone who left", () => {
    const visits = [visit("09:00", 240)];
    expect(loadsOf([person("s-1", "u-none")], visits, [UNIT], MONDAY, named)[0]?.share).toBeNull();
    expect(loadsOf([person("s-1", null)], visits, [UNIT], MONDAY, named)[0]?.share).toBe(0.1);
  });
});

describe("The colour of a visit", () => {
  const after = Date.parse(`${MONDAY}T12:00:00+01:00`);
  it("asks for a look once a visit ended with no arrival recorded", () => {
    expect(toneOf(visit("13:00"), after)).toBe("booked");
    expect(toneOf(visit("09:00"), after)).toBe("awaiting");
    expect(toneOf(visit("09:00", 30, { state: "ARRIVED" }), after)).toBe("confirmed");
    expect(toneOf(visit("09:00", 30, { state: "PATIENT_CANCELLED" }), after)).toBe("cancelled");
  });
});
