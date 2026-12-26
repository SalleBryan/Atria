import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import type { Appointment } from "../patient/data";
import { mondayOf, shiftDate, today } from "./data";
import { countDay, groupOf, minutesLate, sortDay } from "./deskView";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  // The screens read whole lists through apiAll, which calls api from inside its module; route it to the stub.
  apiAll: (path: string) => api(path),
}));

const HOUR = 3600 * 1000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString().replace(/\.\d{3}Z$/, "Z");

const DESK: Me = {
  personId: "p-desk",
  givenName: "Nadine",
  familyName: "Fotso",
  email: null,
  phoneE164: null,
  tenantId: "t-1",
  roles: ["RECEPTIONIST"],
  patientProfileId: null,
  staffId: "s-desk",
  clinicId: "c-akwa",
  phoneVerified: true,
  languages: [],
  permissions: {},
  landing: [],
};
function visit(id: string, hoursAhead: number, patient: string, state = "BOOKED", clinician = "s-mbarga") {
  return {
    appointmentId: id,
    reference: `APT-${id}`,
    clinicId: "c-akwa",
    patientProfileId: patient,
    appointmentTypeId: "at-follow",
    clinicianProfileId: clinician,
    startAt: at(hoursAhead),
    endAt: at(hoursAhead + 0.5),
    state,
    channel: "WEB",
    bookedByRole: "PATIENT",
    createdAt: at(-72),
    version: 1,
  };
}

const PATIENTS = {
  "pp-ama": { givenName: "Ama", familyName: "Darko" },
  "pp-brice": { givenName: "Brice", familyName: "Tagne" },
  "pp-ines": { givenName: "Ines", familyName: "Beyala" },
  "pp-joel": { givenName: "Joel", familyName: "Essomba" },
};
/** Half an hour each: here, never came, late, still ahead. */
const SCHEDULE = {
  appointments: [
    visit("ahead", 0.1, "pp-brice"),
    visit("late", -0.2, "pp-ines", "CONFIRMED", "s-nkoulou"),
    visit("here", -0.3, "pp-ama", "ARRIVED"),
    visit("never", -2, "pp-joel"),
  ],
  patients: PATIENTS,
};

function respond(schedule: { appointments: unknown[]; patients: Record<string, unknown> } = SCHEDULE) {
  api.mockImplementation(async (path: string) => {
    if (path === "/clinicians") {
      return {
        clinicians: [
          { clinicianProfileId: "s-mbarga", clinicId: "c-akwa", givenName: "Esther", familyName: "Mbarga", specialty: "Paediatrics" },
          { clinicianProfileId: "s-nkoulou", clinicId: "c-akwa", givenName: "Jean-Paul", familyName: "Nkoulou", specialty: "Cardiology" },
        ],
      };
    }
    if (path === "/clinics")
      return { clinics: [{ clinicId: "c-akwa", name: "Medical Outpatient Unit", address: null, phone: null, openingHours: null }] };
    if (path === "/appointment-types") return { appointmentTypes: [{ appointmentTypeId: "at-follow", name: "Follow-up consultation" }] };
    if (path.startsWith("/clinics/c-akwa/day") || path.startsWith("/clinicians/s-mbarga/calendar")) return schedule;
    if (/^\/appointments\/[^/]+\/(arrive|no-show)$/.test(path)) return {};
    throw new Error(`unexpected ${path}`);
  });
}

function Where() {
  const { pathname, search } = useLocation();
  return <span data-testid="where">{pathname + search}</span>;
}

function renderConsole(me: Me, path = "/console", audience: "staff" | "patient" = "staff") {
  const session = { state: { status: "signed-in", me, audience }, refresh: vi.fn(), signOut: vi.fn() };
  return render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            {staffRoutes}
            <Route path="/home" element={<p>patient home</p>} />
          </Routes>
          <Where />
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
}

const NOON = Date.parse("2026-12-23T12:00:00Z");
const timed = (state: string, startMinutes: number, minutes = 30) =>
  ({
    ...visit(state, 0, "pp-ama", state),
    startAt: new Date(NOON + startMinutes * 60000).toISOString(),
    endAt: new Date(NOON + (startMinutes + minutes) * 60000).toISOString(),
  }) as unknown as Appointment;

describe("how the desk's day is sorted", () => {
  it("fr_stf_05: asks about a visit only once its end and the grace have passed", () => {
    expect(groupOf(timed("BOOKED", -59), NOON)).toBe("due");
    expect(groupOf(timed("BOOKED", -60), NOON)).toBe("check");
    expect(groupOf(timed("ARRIVED", -90), NOON)).toBe("here");
    expect(groupOf(timed("IN_CONSULTATION", -90), NOON)).toBe("here");
    for (const state of ["COMPLETED", "NO_SHOW", "PATIENT_CANCELLED", "CLINIC_CANCELLED"])
      expect(groupOf(timed(state, 10), NOON)).toBe("done");
  });

  it("takes as next the earliest visit whose time still works, and lists no untimed request", () => {
    const day = sortDay([timed("CONFIRMED", 40), timed("DISRUPTED", 5), timed("BOOKED", 20), timed("REQUESTED", 1)], NOON);
    expect(day.next?.state).toBe("BOOKED");
    expect(day.due.map((v) => v.state)).toEqual(["DISRUPTED", "BOOKED", "CONFIRMED"]);
    expect(day.all).toHaveLength(3);
  });

  it("fr_stf_02: counts the booked, those who came, those waiting and those who did not", () => {
    const states = ["BOOKED", "DISRUPTED", "ARRIVED", "IN_CONSULTATION", "COMPLETED", "NO_SHOW", "PATIENT_CANCELLED", "CLINIC_CANCELLED"];
    expect(countDay(states.map((state) => timed(state, 10)))).toEqual({ booked: 6, arrived: 3, waiting: 1, missed: 1 });
  });

  it("counts whole minutes late, and none before the time", () => {
    expect(minutesLate(timed("BOOKED", -12), NOON)).toBe(12);
    expect(minutesLate(timed("BOOKED", 12), NOON)).toBe(0);
  });
});

describe("Front desk", () => {
  beforeEach(() => vi.clearAllMocks());

  const names = async () => {
    const list = await screen.findByRole("list", { name: "Visits" });
    return [...list.querySelectorAll(".desk-card-name")].map((n) => n.textContent);
  };
  const open = () => screen.findByRole("complementary", { name: "Selected visit" });

  it("fr_stf_01: opens on who is still to come, the next arrival beside the list, and greets nobody", async () => {
    respond();
    renderConsole(DESK);
    expect(await names()).toEqual(["Ines Beyala", "Brice Tagne"]);
    expect(api).toHaveBeenCalledWith(`/clinics/c-akwa/day?date=${today()}`);
    const panel = await open();
    expect(panel).toHaveTextContent(/Next to arrive, \d\d:\d\d, 1[12] min late/);
    expect(panel).toHaveTextContent("Ines Beyala");
    expect(panel).toHaveTextContent("Dr Jean-Paul Nkoulou · Follow-up consultation");
    expect(document.body).not.toHaveTextContent(/good (morning|afternoon|evening)|welcome|hello/i);
  });

  it("fr_stf_04: records an arrival from the row, and says so", async () => {
    respond();
    renderConsole(DESK);
    await names();
    await userEvent.click(screen.getByRole("button", { name: "Brice Tagne has arrived" }));
    expect(api).toHaveBeenCalledWith("/appointments/ahead/arrive", { method: "POST" });
    expect(await screen.findByText("Brice Tagne is here.")).toBeInTheDocument();
  });

  it("fr_stf_05: asks about whoever never came, and records the answer", async () => {
    respond();
    renderConsole(DESK);
    await names();
    await userEvent.click(screen.getByRole("button", { name: "1 arrival to settle" }));
    expect(await names()).toEqual(["Joel Essomba"]);
    expect(screen.getByRole("button", { name: /Did they come\? 1/ })).toHaveAttribute("aria-pressed", "true");
    expect(await open()).toHaveTextContent(/No arrival recorded, \d\d:\d\d/);
    await userEvent.click(within(await open()).getByRole("button", { name: "Did not come" }));
    expect(api).toHaveBeenCalledWith("/appointments/never/no-show", { method: "POST" });
  });

  it("does not ask when there is nobody to ask about", async () => {
    respond({ appointments: [visit("ahead", 0.1, "pp-brice")], patients: PATIENTS });
    renderConsole(DESK);
    await names();
    expect(screen.queryByRole("button", { name: /to settle|Did they come/ })).not.toBeInTheDocument();
  });

  it("says what went wrong and keeps the visit where it was", async () => {
    respond();
    renderConsole(DESK);
    await names();
    const answer = api.getMockImplementation() as (path: string) => Promise<unknown>;
    api.mockImplementation(async (path: string) => {
      if (path.endsWith("/arrive")) throw new Error("that appointment is already cancelled");
      return answer(path);
    });
    await userEvent.click(screen.getByRole("button", { name: "Brice Tagne has arrived" }));
    expect(await screen.findByText("That appointment is already cancelled.")).toBeInTheDocument();
    expect(await names()).toContain("Brice Tagne");
  });

  it("searches the whole day by name or clinician, and offers the register when nobody matches", async () => {
    respond();
    renderConsole(DESK);
    await names();
    const search = screen.getByRole("combobox", { name: "Patient, clinician or reference" });
    await userEvent.type(search, "joel");
    expect(await names()).toEqual(["Joel Essomba"]);
    await userEvent.clear(search);
    await userEvent.type(search, "zzzz");
    expect(await screen.findByText(/No visit on this day matches/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Look in the register" })).toHaveAttribute("href", "/console/patients");
  });

  it("shows on an empty day what will be listed, and how to book", async () => {
    respond({ appointments: [], patients: {} });
    renderConsole(DESK);
    expect(await screen.findByText("Today's visits will be listed here")).toBeInTheDocument();
    for (const link of screen.getAllByRole("link", { name: "Book a visit" })) expect(link).toHaveAttribute("href", "/console/book");
  });

  it("points from an emptied list to the visits still to be checked", async () => {
    respond({ appointments: [visit("never", -2, "pp-joel")], patients: PATIENTS });
    renderConsole(DESK);
    expect(await screen.findByText("Nobody else is expected today")).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Selected visit" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Check them" }));
    expect(await names()).toEqual(["Joel Essomba"]);
  });

  it("offers another try when the day cannot be read", async () => {
    respond();
    const answer = api.getMockImplementation() as (path: string) => Promise<unknown>;
    let down = true;
    api.mockImplementation(async (path: string) => {
      if (down && path.includes("/day")) throw new Error("offline");
      return answer(path);
    });
    renderConsole(DESK);
    const again = await screen.findByRole("button", { name: "Try again" });
    down = false;
    await userEvent.click(again);
    expect(await names()).toHaveLength(2);
  });

  it("moves to another week or day and back, recording no arrival there", async () => {
    respond();
    renderConsole(DESK);
    await names();
    await userEvent.click(screen.getByRole("button", { name: "Next week" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/clinics/c-akwa/day?date=${shiftDate(today(), 7)}`));
    await names();
    expect(screen.queryByRole("button", { name: /has arrived/ })).not.toBeInTheDocument();
    const days = within(screen.getByRole("navigation", { name: "Days" })).getAllByRole("listitem");
    expect(days).toHaveLength(7);
    const monday = mondayOf(shiftDate(today(), 7));
    await userEvent.click(within(days[0] as HTMLElement).getByRole("button"));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/clinics/c-akwa/day?date=${monday}`));
    await userEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/console$/);
  });

  it("answers on the card itself on a phone, and keeps the search behind its button", async () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    window.dispatchEvent(new Event("resize"));
    try {
      respond();
      renderConsole(DESK);
      await names();
      expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Search" }));
      expect(screen.getByRole("combobox", { name: "Patient, clinician or reference" })).toHaveFocus();
      await userEvent.click(screen.getByRole("button", { name: "Close the search" }));
      await userEvent.click(screen.getByRole("button", { name: "1 arrival to settle" }));
      // Who came is asked with nothing louder on the page.
      expect(screen.queryByRole("complementary", { name: "Selected visit" })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Did not come" }));
      expect(api).toHaveBeenCalledWith("/appointments/never/no-show", { method: "POST" });
    } finally {
      window.innerWidth = width;
      window.dispatchEvent(new Event("resize"));
    }
  });

  const onPhone = async (run: () => Promise<void>) => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    window.dispatchEvent(new Event("resize"));
    try {
      await run();
    } finally {
      window.innerWidth = width;
      window.dispatchEvent(new Event("resize"));
    }
  };

  it("puts the next arrival alone on a phone's strong card, and the others under it", () =>
    onPhone(async () => {
      respond();
      renderConsole(DESK);
      expect(await names()).toEqual(["Brice Tagne"]);
      const card = within(await open());
      expect(card.getByRole("heading", { name: "Ines Beyala" })).toBeInTheDocument();
      expect(card.getByRole("link", { name: "Open visit" })).toHaveAttribute("href", expect.stringContaining("/console/visits/late"));
      await userEvent.click(card.getByRole("button", { name: "Arrived" }));
      expect(api).toHaveBeenCalledWith("/appointments/late/arrive", { method: "POST" });
      // The next one takes its place, and nobody is left to list.
      expect(await screen.findByText("Nobody else is expected after Brice Tagne.")).toBeInTheDocument();
    }));

  it("fr_stf_02: gives the day in numbers, leaving out the ones that are nought", async () => {
    respond();
    const { unmount } = renderConsole(DESK);
    const counts = await screen.findByRole("list", { name: "The day in numbers" });
    expect([...counts.children].map((c) => c.textContent)).toEqual(["4 booked", "1 arrived", "1 waiting"]);
    unmount();
    await onPhone(async () => {
      renderConsole(DESK, "/console?show=all");
      expect(await screen.findByRole("list", { name: "The day in numbers" })).toBeInTheDocument();
    });
  });

  it("keeps the strong colour for a visit with something to record", async () => {
    respond();
    renderConsole(DESK, "/console?show=here");
    const panel = await open();
    expect(panel).toHaveTextContent(/Waiting, \d\d:\d\d/);
    expect(panel.querySelector(".now")).toHaveClass("now-calm");
    expect(within(panel).queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks which, when payments and arrivals are both left to settle", async () => {
    respond();
    const answer = api.getMockImplementation() as (path: string) => Promise<unknown>;
    api.mockImplementation(async (path: string) =>
      path === "/payments" ? { payments: [{ paymentId: "p-1" }, { paymentId: "p-2" }] } : answer(path),
    );
    renderConsole(DESK);
    await names();
    await userEvent.click(await screen.findByRole("button", { name: "2 payments and 1 arrival to settle" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "1 visit ended with no arrival recorded" }));
    expect(await names()).toEqual(["Joel Essomba"]);
    expect(screen.getByRole("link", { name: "2 payments to settle" })).toHaveAttribute("href", "/console/payments");
  });
});
