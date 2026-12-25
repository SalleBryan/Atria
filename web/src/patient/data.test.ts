import { calendarEntry, googleCalendarLink, outlookCalendarLink } from "./calendar";
import { type Appointment, clock, feeText, past, reminderAt, stateLabel, ticketSubtitle, ticketWaits, until, upcoming } from "./data";

const visit = (overrides: Partial<Appointment> = {}): Appointment => ({
  appointmentId: "a-1",
  reference: "APT-4958",
  clinicId: "u-rhb-medicine",
  patientProfileId: "pp-1",
  appointmentTypeId: "at-spec-first",
  clinicianProfileId: "s-mbarga",
  startAt: "2026-09-26T09:00:00Z",
  endAt: "2026-09-26T09:30:00Z",
  state: "BOOKED",
  channel: "WEB",
  bookedByRole: "PATIENT",
  createdAt: "2026-09-24T13:24:00Z",
  version: 1,
  ...overrides,
});

describe("the clinic's clock", () => {
  it("shows times in Douala, not the browser's zone", () => {
    // 09:00 UTC is 10:00 in Douala, all year.
    expect(clock.time("2026-09-26T09:00:00Z")).toBe("10:00");
    expect(clock.time("2026-01-15T09:00:00Z")).toBe("10:00");
  });

  it("writes days as the frames do, with three-letter months", () => {
    expect(clock.day("2026-09-26T09:00:00Z")).toBe("Sat 26 Sep");
    expect(clock.month("2026-09-26T09:00:00Z")).toBe("SEP");
  });

  it("puts 23:30 UTC on the next local date", () => {
    expect(clock.isoDate("2026-09-26T23:30:00Z")).toBe("2026-09-27");
  });

  it("counts down in days, then hours, then minutes", () => {
    const now = new Date("2026-09-24T12:00:00Z");
    expect(until("2026-09-26T09:00:00Z", now)).toBe("2 days");
    expect(until("2026-09-25T09:00:00Z", now)).toBe("Tomorrow");
    expect(until("2026-09-24T15:00:00Z", now)).toBe("3 h");
    expect(until("2026-09-24T12:20:00Z", now)).toBe("20 min");
  });
});

describe("visits", () => {
  it("lists only what is booked and ahead, soonest first", () => {
    const now = new Date("2026-09-24T12:00:00Z");
    const list = [
      visit({ appointmentId: "later", startAt: "2026-10-02T13:20:00Z" }),
      visit({ appointmentId: "soon" }),
      visit({ appointmentId: "cancelled", state: "PATIENT_CANCELLED" }),
      visit({ appointmentId: "past", startAt: "2026-09-01T08:00:00Z" }),
    ];
    expect(upcoming(list, now).map((a) => a.appointmentId)).toEqual(["soon", "later"]);
  });

  it("keeps a queue place ahead until its arrival window closes", () => {
    const now = new Date("2026-09-24T12:00:00Z");
    const place = visit({ appointmentId: "place", sessionId: "se-1", startAt: "2026-09-24T11:50:00Z", endAt: "2026-09-24T12:20:00Z" });
    const visitNow = visit({ appointmentId: "visit", startAt: "2026-09-24T11:50:00Z", endAt: "2026-09-24T12:20:00Z" });
    expect(upcoming([place, visitNow], now).map((a) => a.appointmentId)).toEqual(["place"]);
    expect(past([place, visitNow], now).map((a) => a.appointmentId)).toEqual(["visit"]);
  });

  it("keeps someone who has checked in among the current visits, first, until that day is over", () => {
    const now = new Date("2026-09-24T12:00:00Z");
    const here = visit({ appointmentId: "here", state: "ARRIVED", startAt: "2026-09-24T11:50:00Z", endAt: "2026-09-24T12:20:00Z" });
    const left = visit({ appointmentId: "left", state: "ARRIVED", startAt: "2026-09-23T11:50:00Z", endAt: "2026-09-23T12:20:00Z" });
    const soon = visit({ appointmentId: "soon" });
    expect(upcoming([soon, here, left], now).map((a) => a.appointmentId)).toEqual(["here", "soon"]);
    expect(past([soon, here, left], now).map((a) => a.appointmentId)).toEqual(["left"]);
  });

  it("puts every visit in one list or the other", () => {
    const now = new Date("2026-09-24T12:00:00Z");
    const gone = visit({ appointmentId: "gone", state: "PATIENT_CANCELLED", sessionId: "se-1", endAt: "2026-09-24T12:20:00Z" });
    expect(upcoming([gone], now)).toEqual([]);
    expect(past([gone], now)).toEqual([gone]);
  });

  it("times a reminder by the hospital's own lead", () => {
    const booked = { startAt: "2026-09-26T09:00:00Z", createdAt: "2026-09-24T12:00:00Z" };
    expect(reminderAt(booked, 24)?.toISOString()).toBe("2026-09-25T09:00:00.000Z");
    // Booked inside a 48 hour lead: its confirmation was the text.
    expect(reminderAt(booked, 48)).toBeUndefined();
  });

  it("names every state in the patient's words", () => {
    expect(stateLabel("BOOKED").label).toBe("Confirmed");
    expect(stateLabel("PATIENT_CANCELLED").tone).toBe("cancelled");
    expect(stateLabel("SOMETHING_NEW").label).toBe("SOMETHING_NEW");
  });
});

describe("add to calendar", () => {
  const entry = calendarEntry(
    visit(),
    {
      clinician: {
        clinicianProfileId: "s-mbarga",
        clinicId: "u-rhb-medicine",
        givenName: "Esther",
        familyName: "Mbarga",
        specialty: "Paediatrics",
        qualifications: [],
        registrationYear: 2008,
        seniorityBand: "EXPERIENCED",
        languages: ["fr"],
      },
      clinic: {
        clinicId: "u-rhb-medicine",
        name: "Medical Outpatient Unit",
        address: "Demonstration Hospital, Example Town",
        phone: null,
        openingHours: null,
      },
    },
    new Date("2026-09-24T12:00:00Z"),
  );

  it("is a calendar event in UTC, so every device places it at the clinic's time", () => {
    expect(entry).toContain("DTSTART:20260926T090000Z");
    expect(entry).toContain("DTEND:20260926T093000Z");
    expect(entry).toContain("UID:a-1@atria");
  });

  it("escapes commas in the location, as the format requires", () => {
    expect(entry).toContain("LOCATION:Medical Outpatient Unit\\, Demonstration Hospital\\, Example Town");
  });

  it("uses CRLF line endings and a two hour alarm", () => {
    expect(entry.split("\r\n")[0]).toBe("BEGIN:VCALENDAR");
    expect(entry).toContain("TRIGGER:-PT2H");
  });
});

describe("the calendar links", () => {
  const joined = {
    clinic: { clinicId: "u-rhb-medicine", name: "Medical Outpatient Unit", address: "Example Town", phone: null, openingHours: null },
  };

  it("fills in Google Calendar's new event in UTC", () => {
    const link = new URL(googleCalendarLink(visit(), joined));
    expect(link.origin).toBe("https://calendar.google.com");
    expect(link.searchParams.get("action")).toBe("TEMPLATE");
    expect(link.searchParams.get("dates")).toBe("20260926T090000Z/20260926T093000Z");
    expect(link.searchParams.get("location")).toBe("Medical Outpatient Unit, Example Town");
    expect(link.searchParams.get("details")).toContain("APT-4958");
  });

  it("fills in Outlook's new event with the same times", () => {
    const link = new URL(outlookCalendarLink(visit(), joined));
    expect(link.origin).toBe("https://outlook.live.com");
    expect(link.searchParams.get("startdt")).toBe("2026-09-26T09:00:00.000Z");
    expect(link.searchParams.get("enddt")).toBe("2026-09-26T09:30:00.000Z");
    expect(link.searchParams.get("rru")).toBe("addevent");
  });
});

describe("a procedure request from before they were withdrawn (ADR 0026)", () => {
  it("is behind the patient, never something still to come, and reads as closed", () => {
    const asked = visit({ state: "REQUESTED", startAt: "2026-09-20T08:00:00Z", endAt: "2026-09-20T08:00:00Z" });
    const now = new Date("2026-09-25T08:00:00Z");
    expect(upcoming([asked], now)).toEqual([]);
    expect(past([asked], now)).toEqual([asked]);
    expect(stateLabel("REQUESTED").label).toBe("Closed");
  });
});

describe("a queue ticket in a list (audit F03)", () => {
  it("tells a waiting patient when to arrive", () => {
    expect(ticketWaits("CONFIRMED")).toBe(true);
    expect(ticketSubtitle(visit({ state: "CONFIRMED" }))).toBe("arrive 10:00");
  });

  it("never tells a patient to arrive once the place is given back", () => {
    expect(ticketWaits("PATIENT_CANCELLED")).toBe(false);
    expect(ticketSubtitle(visit({ state: "PATIENT_CANCELLED" }))).toBe("place given back");
    expect(ticketSubtitle(visit({ state: "CLINIC_CANCELLED" }))).toBe("place given back");
  });

  it("shows only the time for a ticket that has been seen or closed", () => {
    expect(ticketSubtitle(visit({ state: "COMPLETED" }))).toBe("10:00");
  });
});

describe("the fee told before booking (audit F10)", () => {
  it("formats the fee in the region's currency", () => {
    expect(feeText({ feeAmountMinor: 15000, feeCurrency: "XAF" })).toBe("15,000 XAF");
  });

  it("falls back to francs when the currency is absent", () => {
    expect(feeText({ feeAmountMinor: 1500 })).toBe("1,500 XAF");
  });

  it("says nothing rather than guess when the type has no fee band", () => {
    expect(feeText({ feeAmountMinor: null })).toBeNull();
    expect(feeText(undefined)).toBeNull();
  });
});
