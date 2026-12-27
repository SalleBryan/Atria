import {
  addUp,
  blanksBefore,
  type DayCount,
  fewAtOnce,
  levelOf,
  monthsOf,
  moved,
  scheduleAt,
  shareOf,
  spanOf,
  totalsOf,
} from "./densityRules";

const day = (date: string, booked = 0, minutes = booked * 30, openMinutes = 480, cancelled = 0): DayCount => ({
  date,
  booked,
  cancelled,
  minutes,
  openMinutes,
});

describe("The dates a month and a year span", () => {
  it("runs from the first to the last, leap years included", () => {
    expect(spanOf("month", "2026-12-26")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(spanOf("month", "2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(spanOf("year", "2026-05-05")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
  it("moves across the turn of a year", () => {
    expect(moved("month", "2026-12-31", 1)).toBe("2027-01-01");
    expect(moved("month", "2026-01-31", -1)).toBe("2025-12-01");
    expect(moved("year", "2026-07-07", -1)).toBe("2025-01-01");
  });
  it("starts its weeks on Monday", () => {
    // 1 December 2026 is a Tuesday, 1 June 2026 a Monday.
    expect(blanksBefore("2026-12-01")).toBe(1);
    expect(blanksBefore("2026-06-01")).toBe(0);
  });
});

describe("How full a day is", () => {
  it.each([
    [0, 0, 480, 0],
    [1, 1, 480, 1],
    [4, 120, 480, 1],
    [5, 121, 480, 2],
    [8, 240, 480, 2],
    [9, 241, 480, 3],
    [12, 360, 480, 3],
    [13, 361, 480, 4],
    [30, 900, 480, 4],
  ])("%i visits taking %i of %i minutes have shade %i", (booked, minutes, open, level) => {
    expect(levelOf(day("2026-12-01", booked, minutes, open))).toBe(level);
  });
  it("still shows a visit on a day the unit is closed, and gives it no share", () => {
    const odd = day("2026-12-25", 2, 60, 0);
    expect(shareOf(odd)).toBeNull();
    expect(levelOf(odd)).toBe(1);
  });
});

describe("Several units and several days", () => {
  it("adds units up date by date", () => {
    const summed = addUp([[day("2026-12-02", 1), day("2026-12-01", 2, 60, 480, 1)], [day("2026-12-01", 3)]]);
    expect(summed).toEqual([day("2026-12-01", 5, 150, 960, 1), day("2026-12-02", 1)]);
  });
  it("totals a run of days, and says which was busiest", () => {
    const totals = totalsOf([day("2026-12-01", 2), day("2026-12-02", 4, 120, 480, 1), day("2026-12-03", 4), day("2026-12-06", 0, 0, 0)]);
    expect(totals).toMatchObject({ booked: 10, cancelled: 1, share: 300 / 1440 });
    expect(totals.busiest?.date).toBe("2026-12-02");
    expect(totalsOf([day("2026-12-06", 0, 0, 0)])).toEqual({ booked: 0, cancelled: 0, share: null, busiest: null });
  });
  it("splits a year into its months", () => {
    const months = monthsOf([day("2026-01-31"), day("2026-02-01"), day("2026-02-02")]);
    expect(months.map((m) => [m.first, m.days.length])).toEqual([
      ["2026-01-01", 1],
      ["2026-02-01", 2],
    ]);
  });
});

it("keeps the unit and the clinician on the way to another range", () => {
  expect(scheduleAt("day", { date: "2026-12-01" })).toBe("/console?date=2026-12-01");
  expect(scheduleAt("year", { date: "2026-12-01", clinic: "c-1", clinician: "s-1" })).toBe(
    "/console/year?date=2026-12-01&clinic=c-1&clinician=s-1",
  );
});

it("asks for a few at a time, and answers in order", async () => {
  let running = 0;
  let most = 0;
  const found = await fewAtOnce([5, 1, 4, 2, 3], 2, async (n) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((done) => setTimeout(done, n));
    running -= 1;
    return n * 10;
  });
  expect(found).toEqual([50, 10, 40, 20, 30]);
  expect(most).toBe(2);
  expect(await fewAtOnce([], 4, async () => 1)).toEqual([]);
});
