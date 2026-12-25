import { askOf, choosesOwnTime, unconfirmed } from "./answers";
import type { Appointment, AppointmentType } from "./data";

const NOW = Date.parse("2026-11-13T08:00:00Z");
const visit = (state: string, extra: Partial<Appointment> = {}) =>
  ({ state, startAt: "2026-11-14T08:00:00Z", sessionId: null, ...extra }) as Appointment;
const SPECIALIST = { serviceLine: "SPECIALIST", bookableBy: "BOTH" } as AppointmentType;
const PROCEDURE = { serviceLine: "PROCEDURE", bookableBy: "STAFF" } as AppointmentType;

describe("What a visit asks of the patient", () => {
  it("asks for a new time when the visit lost its own, also once that time has passed", () => {
    expect(askOf(visit("DISRUPTED"), SPECIALIST, NOW)).toBe("new-time");
    expect(askOf(visit("DISRUPTED", { startAt: "2026-11-13T07:00:00Z" }), SPECIALIST, NOW)).toBe("new-time");
  });

  it("sends the patient to the unit when only staff may set the time", () => {
    expect(askOf(visit("DISRUPTED"), PROCEDURE, NOW)).toBe("call-unit");
    expect(choosesOwnTime(PROCEDURE)).toBe(false);
  });

  it("asks to confirm a placed procedure until it is confirmed or its time passes", () => {
    expect(askOf(visit("BOOKED"), PROCEDURE, NOW)).toBe("confirm-time");
    expect(askOf(visit("CONFIRMED"), PROCEDURE, NOW)).toBeNull();
    expect(askOf(visit("BOOKED", { startAt: "2026-11-13T07:00:00Z" }), PROCEDURE, NOW)).toBeNull();
  });

  it("asks again when staff move a procedure to another time", () => {
    expect(askOf(visit("RESCHEDULED"), PROCEDURE, NOW)).toBe("confirm-time");
    expect(unconfirmed(visit("RESCHEDULED"), PROCEDURE)).toBe(true);
    expect(unconfirmed(visit("CONFIRMED"), PROCEDURE)).toBe(false);
    expect(unconfirmed(visit("BOOKED"), SPECIALIST)).toBe(false);
  });

  it("asks nothing of any other visit", () => {
    for (const state of [
      "REQUESTED",
      "DECLINED",
      "BOOKED",
      "CONFIRMED",
      "RESCHEDULED",
      "COMPLETED",
      "PATIENT_CANCELLED",
      "CLINIC_CANCELLED",
    ]) {
      expect(askOf(visit(state), SPECIALIST, NOW)).toBeNull();
    }
    expect(askOf(visit("BOOKED", { sessionId: "s-1" }), SPECIALIST, NOW)).toBeNull();
  });
});
