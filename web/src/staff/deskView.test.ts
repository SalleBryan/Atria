import type { Appointment } from "../patient/data";
import { minutesLate } from "./deskView";

const NOW = Date.parse("2026-12-30T10:00:00Z");
const at = (minutes: number) => new Date(NOW + minutes * 60000).toISOString();

describe("How late somebody is", () => {
  it("counts from the time of a visit that has one", () => {
    expect(minutesLate({ startAt: at(-13) } as Appointment, NOW)).toBe(13);
    expect(minutesLate({ startAt: at(5) } as Appointment, NOW)).toBe(0);
  });

  it("counts a place in the queue from the end of its arrival window (ADR 0022)", () => {
    expect(minutesLate({ startAt: at(-13), arrivalWindowEnd: at(17) } as Appointment, NOW)).toBe(0);
    expect(minutesLate({ startAt: at(-42), arrivalWindowEnd: at(-12) } as Appointment, NOW)).toBe(12);
  });
});
