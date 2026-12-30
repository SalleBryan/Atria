import {
  byDay,
  type LiveQueue,
  marksOf,
  minutesLeft,
  nextOf,
  perHour,
  progressOf,
  type Session,
  sessionNow,
  sortQueue,
  type Ticket,
} from "./queueView";

const ticket = (position: number, state: string, extra: Partial<Ticket> = {}) =>
  ({ appointmentId: `a-${position}`, position, state, ...extra }) as Ticket;
const preview = (extra: Partial<NonNullable<LiveQueue["callPreview"]>>) => ({
  candidate: null,
  bypassed: [],
  hold: null,
  expectedConsultMinutes: 15,
  wouldBreachWindow: false,
  ...extra,
});

describe("The desk opens on the session that matters now", () => {
  const session = (sessionId: string, status: Session["status"], over?: boolean) => ({ sessionId, status, over }) as Session;
  const opened = (...todays: Session[]) => sessionNow(todays)?.sessionId;

  it("passes a morning that nobody closed, once it is over", () => {
    expect(opened(session("morning", "RUNNING", true), session("afternoon", "OPEN", false))).toBe("afternoon");
  });

  it("stays on a morning that runs late with patients still here", () => {
    expect(opened(session("morning", "RUNNING", false), session("afternoon", "OPEN", false))).toBe("morning");
  });

  it("shows the last one left open when the day is over, and the first when all are closed", () => {
    const evening = session("evening", "CLOSED", true);
    expect(opened(session("morning", "RUNNING", true), session("afternoon", "RUNNING", true), evening)).toBe("afternoon");
    expect(opened(session("morning", "CLOSED", true), evening)).toBe("morning");
    expect(opened()).toBeUndefined();
  });
});

describe("What to do next is the server's decision, put into words", () => {
  it("calls whoever the server chose, not the first in line", () => {
    const next = nextOf({
      appointments: [ticket(2, "ARRIVED"), ticket(5, "ARRIVED", { urgent: true })],
      callPreview: preview({ candidate: "a-5" }),
    });
    expect(next).toMatchObject({ kind: "call", ticket: { position: 5 } });
  });
  it("keeps the first in line who is here when an arrival is newer than the server's answer", () => {
    expect(nextOf({ appointments: [ticket(3, "ARRIVED")], callPreview: preview({}) })).toMatchObject({
      kind: "call",
      ticket: { position: 3 },
    });
  });
  it("waits while the doctor is held, and offers another only when someone is here", () => {
    const hold = { appointmentId: "a-1", position: 1, until: "2026-12-24T09:00:00Z", running: true };
    const held = (state: string) => nextOf({ appointments: [ticket(1, "BOOKED"), ticket(2, state)], callPreview: preview({ hold }) });
    expect(held("ARRIVED")).toMatchObject({ kind: "held", position: 1, canCall: true });
    expect(held("BOOKED")).toMatchObject({ kind: "held", canCall: false });
  });
  it("names the first expected when nobody is here, then says it is finished, or empty", () => {
    expect(nextOf({ appointments: [ticket(4, "BOOKED"), ticket(3, "CONFIRMED")] })).toMatchObject({
      kind: "absent",
      ticket: { position: 3 },
    });
    expect(nextOf({ appointments: [ticket(1, "COMPLETED"), ticket(2, "IN_CONSULTATION")] })).toEqual({ kind: "finished" });
    expect(nextOf({ appointments: [] })).toEqual({ kind: "nobody" });
  });
});

describe("Places, figures and marks", () => {
  const all = [
    ticket(4, "BOOKED"),
    ticket(1, "COMPLETED"),
    ticket(3, "ARRIVED"),
    ticket(2, "IN_CONSULTATION"),
    ticket(5, "PATIENT_CANCELLED"),
    ticket(6, "NO_SHOW"),
  ];
  it("groups the places and keeps them in the order they were taken", () => {
    const sorted = sortQueue(all);
    expect(sorted.line.map((t) => t.position)).toEqual([3, 4]);
    expect(sorted.done.map((t) => t.position)).toEqual([1, 5, 6]);
  });
  it("leaves out those who cancelled or never came from the session's bar", () => {
    expect(progressOf(all)).toEqual({ seen: 1, with: 1, here: 1, waiting: 1, total: 4 });
  });
  it("says late instead of not here yet, and an invitation only while they are still awaited", () => {
    const invite = { status: "accepted", sentAt: "", expiresAt: "", answer: "YES", eta: null } as const;
    expect(marksOf(ticket(1, "BOOKED", { due: true, late: true })).map((m) => m.key)).toEqual(["late"]);
    expect(marksOf(ticket(1, "BOOKED", { due: true, bypassCount: 1, invite })).map((m) => m.key)).toEqual(["absent", "passed", "accepted"]);
    expect(marksOf(ticket(1, "ARRIVED", { urgent: true, invite })).map((m) => m.key)).toEqual(["urgent"]);
  });
  it("counts down whole minutes and never below none", () => {
    const now = Date.parse("2026-12-24T09:00:00Z");
    expect(minutesLeft("2026-12-24T09:03:10Z", now)).toBe(4);
    expect(minutesLeft("2026-12-24T08:59:00Z", now)).toBe(0);
  });
  it("rounds a pace to one decimal and puts sessions under their day", () => {
    expect([perHour(0.52), perHour("4"), perHour(13.5)]).toEqual(["0.5", "4", "13.5"]);
    const s = (sessionDate: string, startTime: string) => ({ sessionDate, startTime }) as Session;
    expect(
      byDay([s("2026-12-25", "07:30"), s("2026-12-24", "13:00"), s("2026-12-24", "07:30")]).map(([d, l]) => [d, l.map((x) => x.startTime)]),
    ).toEqual([
      ["2026-12-24", ["07:30", "13:00"]],
      ["2026-12-25", ["07:30"]],
    ]);
  });
});
