import { type Appointment } from "./data";
import { msToNextEnd, placeToday, queueOffer, type QueueSession } from "./queueToday";

const session = (sessionDate: string, startTime: string, endTime: string, remaining = 5): QueueSession => ({
  sessionId: `${sessionDate}-${startTime}`,
  clinicId: "c-opd",
  sessionDate,
  startTime,
  endTime,
  remaining,
  partOfDay: Number(startTime.slice(0, 2)) < 12 ? "MORNING" : "AFTERNOON",
});
// The hospital's clock is an hour ahead of UTC.
const at = (time: string) => new Date(`2026-12-22T${time}:00+01:00`);
const MORNING = session("2026-12-22", "07:30", "12:00");
const AFTERNOON = session("2026-12-22", "13:00", "16:30");
const TOMORROW = session("2026-12-23", "07:30", "12:00");
const ALL = [TOMORROW, AFTERNOON, MORNING];

describe("queueOffer", () => {
  it("offers the session that is running, then the next one today", () => {
    expect(queueOffer(ALL, at("09:00"))).toEqual({ kind: "today", session: MORNING, started: true });
    expect(queueOffer(ALL, at("06:00"))).toEqual({ kind: "today", session: MORNING, started: false });
    expect(queueOffer(ALL, at("12:00"))).toEqual({ kind: "today", session: AFTERNOON, started: false });
  });

  it("passes over a full session to one with places", () => {
    expect(queueOffer([{ ...MORNING, remaining: 0 }, AFTERNOON], at("09:00"))).toMatchObject({ kind: "today", session: AFTERNOON });
  });

  it("never says today once today is over or full, and says which", () => {
    expect(queueOffer(ALL, at("16:30"))).toEqual({ kind: "later", session: TOMORROW, full: false });
    expect(queueOffer([{ ...AFTERNOON, remaining: 0 }, TOMORROW], at("14:00"))).toEqual({
      kind: "later",
      session: TOMORROW,
      full: true,
    });
  });

  it("tells full from unpublished", () => {
    expect(queueOffer([{ ...TOMORROW, remaining: 0 }], at("14:00"))).toEqual({ kind: "full" });
    expect(queueOffer([MORNING], at("14:00"))).toEqual({ kind: "none" });
    expect(queueOffer([], at("14:00"))).toEqual({ kind: "none" });
  });
});

describe("placeToday", () => {
  const ticket = (overrides: Partial<Appointment> = {}) =>
    ({
      appointmentId: "t-1",
      sessionId: MORNING.sessionId,
      state: "BOOKED",
      startAt: at("09:00").toISOString(),
      endAt: at("09:30").toISOString(),
      ...overrides,
    }) as Appointment;

  it("finds a place still held, also after its window while the session runs", () => {
    expect(placeToday([ticket()], ALL, at("08:00"))?.appointmentId).toBe("t-1");
    expect(placeToday([ticket()], ALL, at("10:30"))?.appointmentId).toBe("t-1");
  });

  it("forgets one that was given back, is over, or is for another day", () => {
    expect(placeToday([ticket({ state: "PATIENT_CANCELLED" })], ALL, at("08:00"))).toBeUndefined();
    expect(placeToday([ticket()], ALL, at("12:30"))).toBeUndefined();
    expect(placeToday([ticket({ sessionId: null })], ALL, at("08:00"))).toBeUndefined();
    expect(placeToday([ticket({ startAt: "2026-12-23T08:00:00Z", endAt: "2026-12-23T08:30:00Z" })], ALL, at("08:00"))).toBeUndefined();
  });
});

it("msToNextEnd is the time to the soonest end today", () => {
  expect(msToNextEnd(ALL, at("11:30"))).toBe(30 * 60000);
  expect(msToNextEnd(ALL, at("18:00"))).toBeUndefined();
});
