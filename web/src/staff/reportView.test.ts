import en from "../i18n/locales/en/reports.json";
import { type QueueFigures, queueRows } from "../utils/reportExport";
import { endings, keptWindow, periodText, queueFacts, reportPath, spanOf, startOf, stepped, whichPeriod } from "./reportView";

const QUEUE: QueueFigures = {
  tickets: 20,
  seen: 16,
  byChannel: { ONLINE: 12, WALK_IN: 8 },
  medianWaitMinutes: 75,
  medianConsultationMinutes: 24,
  arrivedInWindow: 10,
  promiseBreached: 3,
  medianBreachMinutes: 14,
  longestBreachMinutes: 40,
  bypassed: 2,
  urgent: 1,
  late: 2,
  doctorIdleWhileWaitingMinutes: 55,
};

describe("Reports, the rules", () => {
  it("names the period we are in and the one before, and no other", () => {
    expect(whichPeriod("2026-12-21", "week", "2026-12-24")).toBe("now");
    expect(whichPeriod("2026-12-20", "week", "2026-12-24")).toBe("last");
    expect(whichPeriod("2026-12-07", "week", "2026-12-24")).toBe("older");
    expect(whichPeriod("2025-12-01", "month", "2026-01-31")).toBe("last");
    expect(whichPeriod("2026-12-23", "day", "2026-12-24")).toBe("last");
  });

  it("starts each period on its first day", () => {
    expect(startOf("2026-12-24", "day")).toBe("2026-12-24");
    expect(startOf("2026-12-24", "week")).toBe("2026-12-21");
    expect(startOf("2026-12-27", "week")).toBe("2026-12-21");
    expect(startOf("2026-12-24", "month")).toBe("2026-12-01");
    // The 31st must not roll into another month on the way.
    expect(startOf("2026-12-31", "year")).toBe("2026-01-01");
  });

  it("steps whole periods, from a month's last day too", () => {
    expect(stepped("2026-03-31", "month", -1)).toBe("2026-02-01");
    expect(stepped("2026-12-31", "month", 1)).toBe("2027-01-01");
    expect(stepped("2026-01-01", "week", -1)).toBe("2025-12-22");
    expect(stepped("2028-02-29", "year", 1)).toBe("2029-01-01");
  });

  it("reads an unknown period as a week", () => {
    expect(spanOf("decade")).toBe("week");
    expect(spanOf(null)).toBe("week");
    expect(spanOf("year")).toBe("year");
  });

  it("asks the service as it always did", () => {
    expect(reportPath(null, "week", "2026-12-24", false)).toBe("/reports?week=2026-12-21");
    expect(reportPath("u 1", "month", "2026-12-24", true)).toBe(
      "/clinics/u%201/report?date=2026-12-01&granularity=month&before=2026-11-01",
    );
  });

  it("writes the period in the reader's language", () => {
    expect(periodText("2026-12-24", "week", "en", "to")).toBe("21 December to 27 December");
    expect(periodText("2026-12-24", "week", "fr", "au")).toBe("21 décembre au 27 décembre");
    expect(periodText("2026-12-24", "month", "pcm", "to")).toBe("December 2026");
    expect(periodText("2026-12-24", "year", "en", "to")).toBe("2026");
  });

  it("accounts for every visit once, with amber between green and red", () => {
    const all = endings({ booked: 12, attended: 6, noShow: 2, cancelled: 1, lateCancelled: 1 });
    expect(all.map((e) => e.id)).toEqual(["attended", "cancelled", "lateCancelled", "noShow", "open"]);
    expect(all.reduce((sum, e) => sum + e.value, 0)).toBe(12);
    expect(endings({ booked: 1, attended: 2, noShow: 0, cancelled: 0, lateCancelled: 0 }).at(-1)?.value).toBe(0);
  });

  it("says nothing of the arrival window when nobody arrived in it", () => {
    expect(keptWindow(QUEUE)).toEqual({ kept: 7, of: 10 });
    expect(keptWindow({ ...QUEUE, arrivedInWindow: 0, promiseBreached: 0 })).toBeNull();
  });

  it("shows on screen every queue figure the files hold, under the same name", () => {
    const words = en.queue as unknown as Record<string, string> & { taken: Record<string, string> };
    const onScreen = [...queueFacts(QUEUE).map((f) => words[f.id]), words.kept, ...Object.keys(QUEUE.byChannel).map((c) => words.taken[c])];
    const inFiles = queueRows(QUEUE).map(([label]) => label);
    expect(onScreen).toHaveLength(inFiles.length);
    // The files say "Taken online booking"; the screen says it plainly.
    expect(onScreen.map((label) => (label === "Taken online" ? "Taken online booking" : label)).sort()).toEqual([...inFiles].sort());
  });
});
