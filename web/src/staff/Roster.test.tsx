/** The unit's doctors on a day (FR-STF-08): what the page asks, says and leads to. */

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { shiftDate, today } from "./data";
import { staffRoutes } from "./routes";
import type { RosterRow } from "./rosterView";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  apiAll: (path: string) => api(path),
}));
const tier = vi.hoisted(() => ({ now: "desktop" }));
vi.mock("../layout/fit", async (original) => ({ ...(await original<typeof import("../layout/fit")>()), useTier: () => tier.now }));

const DESK = {
  personId: "p",
  givenName: "Nadine",
  familyName: "Fotso",
  tenantId: "t-1",
  roles: ["RECEPTIONIST"],
  patientProfileId: null,
  staffId: "s-desk",
  clinicId: "u-med",
} as unknown as Me;
const row = (id: string, givenName: string, familyName: string, specialty: string, more: Partial<RosterRow> = {}): RosterRow => ({
  clinicianProfileId: id,
  givenName,
  familyName,
  specialty,
  status: "ON_SHIFT",
  startsAt: "07:30",
  endsAt: "15:30",
  timeOff: [],
  visits: 3,
  bookedMinutes: 90,
  workingMinutes: 480,
  load: 0.19,
  ...more,
});
const AWAY: Partial<RosterRow> = {
  status: "LEAVE",
  timeOff: [{ kind: "LEAVE", startTime: null, endTime: null }],
  visits: 0,
  bookedMinutes: 0,
  workingMinutes: 0,
  load: null,
};

let rows: RosterRow[] = [];
let broken = false;
let bookable = "BOTH";
const asked: string[] = [];
beforeEach(() => {
  asked.length = 0;
  broken = false;
  bookable = "BOTH";
  tier.now = "desktop";
  rows = [row("s-1", "Ernest", "Tabi", "Cardiology"), row("s-2", "Aicha", "Bello", "Dermatology", AWAY)];
  api.mockImplementation(async (path: string) => {
    asked.push(path);
    if (path === "/clinicians") return { clinicians: [] };
    if (path === "/clinics") return { clinics: [{ clinicId: "u-med", name: "Medical Unit" }] };
    if (path === "/appointment-types")
      return {
        appointmentTypes: [
          {
            appointmentTypeId: "at",
            code: "SPEC_FIRST",
            name: "First",
            serviceLine: "SPECIALIST",
            durationUnits: 3,
            bookableBy: bookable,
            clinicIds: ["u-med"],
          },
        ],
      };
    if (path.includes("/roster?")) {
      if (broken) throw new Error("offline");
      return { clinicId: "u-med", date: "", onShift: 0, clinicians: rows };
    }
    throw new Error(`unexpected ${path}`);
  });
});
function open(at = "/console/roster", me = DESK) {
  const session = { state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
  render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            {staffRoutes}
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
}

describe("the roster", () => {
  it("fr_stf_08: opens the first doctor, with their time booked and left, and books with them", async () => {
    open();
    const panel = await screen.findByRole("region", { name: "Dr Ernest Tabi" });
    expect(await within(panel).findByRole("link", { name: "Book a visit" })).toHaveAttribute("href", "/console/book?clinician=s-1");
    expect(within(panel).getByRole("link", { name: "See their visits" })).toHaveAttribute("href", `/console?date=${today()}&clinician=s-1`);
    expect(screen.getByText("1 h 30 of 8 h")).toBeInTheDocument();
    expect(screen.getByText("6 h 30")).toBeInTheDocument();
  });

  it("fr_stf_08: lists who is away on their own", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: /Away/ }));
    expect(screen.queryByRole("button", { name: /Ernest Tabi/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Aicha Bello/ })).toHaveTextContent("Not workingLeave all day");
  });

  it("fr_stf_08: reads another day when one is chosen", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole("region", { name: "Dr Ernest Tabi" });
    await user.click(screen.getByRole("button", { name: "Next week" }));
    expect(asked.at(-1)).toBe(`/clinics/u-med/roster?date=${shiftDate(today(), 7)}`);
  });

  it("fr_stf_08: a day nobody works says so and leads on", async () => {
    rows = [row("s-2", "Aicha", "Bello", "Dermatology", AWAY)];
    const user = userEvent.setup();
    open();
    expect(await screen.findByText(/^Nobody works on/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "See who is away" }));
    expect(screen.getByRole("button", { name: /Aicha Bello/ })).toBeInTheDocument();
  });

  it("fr_stf_08: a day already gone is not offered for booking", async () => {
    rows = [row("s-1", "Ernest", "Tabi", "Cardiology", { status: "SCHEDULED" })];
    open(`/console/roster?date=${shiftDate(today(), -1)}`);
    const panel = await screen.findByRole("region", { name: "Dr Ernest Tabi" });
    expect(within(panel).getByText("Worked")).toBeInTheDocument();
    expect(within(panel).queryByRole("link", { name: "Book a visit" })).not.toBeInTheDocument();
  });

  it("fr_stf_08: a unit whose visits staff cannot book offers none", async () => {
    bookable = "PATIENT";
    open();
    const panel = await screen.findByRole("region", { name: "Dr Ernest Tabi" });
    expect(within(panel).queryByRole("link", { name: "Book a visit" })).not.toBeInTheDocument();
  });

  it("fr_stf_08: a long roster can be searched, and no match leads back", async () => {
    rows = Array.from({ length: 7 }, (_, i) => row(`s-${i}`, `Doc${i}`, "Etoa", i ? "Surgery" : "Cardiology"));
    const user = userEvent.setup();
    open();
    const search = await screen.findByRole("combobox", { name: "Name or specialty" });
    await user.type(search, "cardio");
    expect(screen.getAllByRole("meter")).toHaveLength(1);
    await user.type(search, "zzz");
    await user.click(screen.getByRole("button", { name: "Show every doctor" }));
    expect(screen.getAllByRole("meter")).toHaveLength(7);
  });

  it("fr_stf_08: a unit with no doctors says so", async () => {
    rows = [];
    open();
    expect(await screen.findByText("No doctors in this unit yet")).toBeInTheDocument();
  });

  it("fr_stf_08: a roster that cannot be read can be asked for again", async () => {
    broken = true;
    const user = userEvent.setup();
    open();
    await screen.findByText("The roster could not be loaded");
    broken = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Dr Ernest Tabi" })).toBeInTheDocument();
  });

  it("fr_stf_08: on a phone a doctor opens from the foot of the screen", async () => {
    tier.now = "mobile";
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: /Ernest Tabi/ }));
    const sheet = screen.getByRole("dialog", { name: "Dr Ernest Tabi" });
    expect(within(sheet).getByText("07:30 to 15:30")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("fr_stf_08: says who works in a line, and opens a doctor on a sheet on a tablet too", async () => {
    tier.now = "tablet";
    const user = userEvent.setup();
    open();
    expect(await screen.findByText("1 of 2 doctors is working now")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Dr Ernest Tabi" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Ernest Tabi/ }));
    expect(screen.getByRole("dialog", { name: "Dr Ernest Tabi" })).toBeInTheDocument();
  });

  it("fr_stf_08: is not a clinician's page", async () => {
    open("/console/roster", { ...DESK, roles: ["CLINICIAN"] } as Me);
    expect(screen.queryByRole("heading", { name: "Roster" })).not.toBeInTheDocument();
  });
});
