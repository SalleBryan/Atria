import { awayAllDay, hoursOn, placeOf, type RosterRow, sortRoster, spanOf, summaryOf } from "./rosterView";

const row = (id: string, status: RosterRow["status"], more: Partial<RosterRow> = {}): RosterRow => ({
  clinicianProfileId: id,
  givenName: id,
  familyName: null,
  specialty: null,
  status,
  startsAt: status === "OFF" ? null : "07:30",
  endsAt: status === "OFF" ? null : "15:30",
  timeOff: [],
  visits: 0,
  bookedMinutes: 0,
  workingMinutes: 480,
  load: 0,
  ...more,
});
const wholeDay = { kind: "UNAVAILABLE", startTime: null, endTime: null };
const lunch = { kind: "BLOCK", startTime: "12:00", endTime: "13:00" };

describe("the roster's rules (FR-STF-08)", () => {
  it("fr_stf_08: away is the whole day; an hour blocked or a day finished still works", () => {
    expect(awayAllDay(row("a", "OFF"))).toBe(true);
    expect(awayAllDay(row("a", "LEAVE"))).toBe(true);
    expect(awayAllDay(row("a", "UNAVAILABLE", { timeOff: [wholeDay] }))).toBe(true);
    expect(awayAllDay(row("a", "UNAVAILABLE", { timeOff: [lunch] }))).toBe(false);
    expect(awayAllDay(row("a", "FINISHED"))).toBe(false);
  });

  it("fr_stf_08: every doctor is either working or away, in the server's order", () => {
    const rows = [row("a", "ON_SHIFT"), row("b", "LATER"), row("c", "LEAVE"), row("d", "OFF")];
    const { all, working, away } = sortRoster(rows);
    expect(all).toEqual(rows);
    expect(working.map((r) => r.clinicianProfileId)).toEqual(["a", "b"]);
    expect(away.map((r) => r.clinicianProfileId)).toEqual(["c", "d"]);
  });

  it("fr_stf_08: says who is working now, and otherwise who is first, a pause, or the end of the day", () => {
    expect(summaryOf([row("a", "ON_SHIFT"), row("b", "LATER")], true)).toEqual({ kind: "now", count: 1, of: 2 });
    const early = row("early", "LATER", { startsAt: "08:00" });
    expect(summaryOf([row("late", "LATER", { startsAt: "13:00" }), early, row("x", "FINISHED")], true)).toEqual({
      kind: "next",
      row: early,
    });
    expect(summaryOf([row("a", "UNAVAILABLE", { timeOff: [lunch] })], true)).toEqual({ kind: "pause" });
    expect(summaryOf([row("a", "FINISHED"), row("b", "OFF")], true)).toEqual({ kind: "over" });
  });

  it("fr_stf_08: on another day only who works is known, and nobody working is said as that", () => {
    expect(summaryOf([row("a", "SCHEDULED"), row("b", "LEAVE")], false)).toEqual({ kind: "day", count: 1, of: 2 });
    expect(summaryOf([row("a", "OFF"), row("b", "LEAVE")], true)).toEqual({ kind: "nobody" });
    expect(summaryOf([], true)).toEqual({ kind: "nobody" });
  });

  it("fr_stf_08: draws every day to one scale of whole hours", () => {
    const span = spanOf([row("a", "ON_SHIFT"), row("b", "LATER", { startsAt: "12:00", endsAt: "19:15" }), row("c", "OFF")]);
    expect(span).toEqual({ from: 420, to: 1200 });
    expect(spanOf([row("c", "LEAVE")])).toBeNull();
    expect(placeOf({ from: 420, to: 1020 }, 720, 780)).toEqual({ left: 50, width: 10 });
    expect(placeOf({ from: 420, to: 1020 }, 300, 480)).toEqual({ left: 0, width: 10 });
    expect(placeOf({ from: 420, to: 1020 }, 60, 120)).toBeNull();
  });

  it("fr_stf_08: writes the hours whole, never past the end", () => {
    expect(hoursOn({ from: 420, to: 600 })).toEqual([420, 480, 540]);
    expect(hoursOn({ from: 420, to: 1200 })).toEqual([420, 600, 780, 960, 1140]);
  });
});
