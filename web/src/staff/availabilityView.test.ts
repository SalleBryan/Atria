import { weekFrom } from "../components/WeekHours";
import { changedDays, daysBetween, inOrder, isNow, type TimeOff, todayOf, totalOf, wrongWith } from "./availabilityView";

const off = (more: Partial<TimeOff> = {}): TimeOff => ({
  groupId: "x",
  kind: "BLOCK",
  from: "2026-12-24",
  to: "2026-12-24",
  startTime: null,
  endTime: null,
  reason: null,
  ...more,
});
const HOURS = { "0": { start: "08:00", end: "16:30" }, "3": { start: "08:00", end: "12:00" } };
const at = (time: string, weekday = 3) => ({ date: "2026-12-24", time, weekday });

describe("a clinician's week (FR-DIR-03)", () => {
  it("fr_dir_03: counts the days and hours worked", () => {
    expect(totalOf(weekFrom(HOURS))).toEqual({ days: 2, minutes: 750 });
    expect(totalOf(weekFrom({}))).toEqual({ days: 0, minutes: 0 });
  });

  it("fr_dir_03: a day counts as changed only when what is booked would change", () => {
    const was = weekFrom(HOURS);
    expect(changedDays(was, was)).toEqual([]);
    expect(changedDays(was, { ...was, "0": { on: true, start: "09:00", end: "16:30" } })).toEqual(["0"]);
    expect(changedDays(was, { ...was, "1": { on: false, start: "10:00", end: "11:00" } })).toEqual([]);
    expect(changedDays(was, { ...was, "1": { on: true, start: "08:00", end: "16:00" } })).toEqual(["1"]);
  });

  it("fr_dir_03: refuses a day that ends first, and a week with no day, which would open the unit's hours", () => {
    const week = weekFrom(HOURS);
    expect(wrongWith(week)).toBeNull();
    expect(wrongWith({ ...week, "0": { on: true, start: "16:00", end: "08:00" } })).toEqual({ kind: "backwards", day: "0" });
    expect(wrongWith({ ...week, "0": { on: false, start: "16:00", end: "08:00" } })).toBeNull();
    expect(wrongWith(weekFrom({}))).toEqual({ kind: "none" });
  });
});

describe("time off (FR-DIR-04, FR-DIR-05)", () => {
  it("fr_dir_04: is under way inside its hours, and all day when it has none", () => {
    const part = off({ startTime: "10:00", endTime: "11:00" });
    expect(isNow(part, "2026-12-24", "10:00")).toBe(true);
    expect(isNow(part, "2026-12-24", "11:00")).toBe(false);
    expect(isNow(off({ from: "2026-12-20", to: "2026-12-26" }), "2026-12-24", "23:00")).toBe(true);
    expect(isNow(off({ from: "2026-12-25", to: "2026-12-26" }), "2026-12-24", "10:00")).toBe(false);
  });

  it("fr_dir_04: lists the soonest first", () => {
    const [a, b, c] = [
      off({ groupId: "a", from: "2026-12-30" }),
      off({ groupId: "b", startTime: "14:00" }),
      off({ groupId: "c", startTime: "09:00" }),
    ];
    expect(inOrder([a, b, c]).map((o) => o.groupId)).toEqual(["c", "b", "a"]);
  });

  it("fr_dir_05: says what today is", () => {
    const lunch = off({ startTime: "10:00", endTime: "11:00" });
    const evening = off({ startTime: "18:00", endTime: "20:00" });
    expect(todayOf(HOURS, [], at("09:00"))).toEqual({ kind: "works", start: "08:00", end: "12:00" });
    expect(todayOf(HOURS, [lunch], at("10:30"))).toEqual({ kind: "away", off: lunch });
    expect(todayOf(HOURS, [lunch], at("11:30")).kind).toBe("works");
    expect(todayOf(HOURS, [evening], at("19:00")).kind).toBe("works");
    expect(todayOf(HOURS, [off()], at("09:00", 5)).kind).toBe("off");
  });

  it("fr_dir_05: counts both ends of a leave", () => {
    expect(daysBetween("2026-12-24", "2026-12-24")).toBe(1);
    expect(daysBetween("2026-12-24", "2027-01-02")).toBe(10);
  });
});
