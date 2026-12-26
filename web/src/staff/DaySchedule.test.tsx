import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import type { Appointment, Clinic } from "../patient/data";
import { noonOf, shiftDate, today } from "./data";
import { unitsOfDay } from "./hospitalView";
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
/** An administrator reads every unit; the other roles' pages have their own tests. */
const ADMIN: Me = { ...DESK, givenName: "Sandrine", familyName: "Eyenga", roles: ["TENANT_ADMIN"], staffId: "s-admin", clinicId: null };

function visit(id: string, hoursAhead: number, patient: string, state = "BOOKED", clinicId = "c-med", clinician = "s-mbarga") {
  return {
    appointmentId: id,
    reference: `APT-${id}`,
    clinicId,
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
const EVERY_DAY = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [String(i), { start: "07:30", end: "15:30" }]));
const unit = (clinicId: string, name: string, openingHours: object | null = EVERY_DAY) => ({
  clinicId,
  name,
  address: null,
  phone: null,
  openingHours,
});
const UNITS = [unit("c-closed", "Closed Unit", {}), unit("c-eye", "Eye Unit"), unit("c-med", "Medical Unit")];

const PATIENTS = {
  "pp-ama": { givenName: "Ama", familyName: "Darko" },
  "pp-brice": { givenName: "Brice", familyName: "Tagne" },
  "pp-carine": { givenName: "Carine", familyName: "Ndi" },
  "pp-didier": { givenName: "Didier", familyName: "Foka" },
};
const VISITS = [
  visit("a", 0.1, "pp-brice"),
  visit("b", 0.2, "pp-ama", "PATIENT_CANCELLED"),
  visit("c", -1, "pp-carine", "COMPLETED"),
  visit("d", 0, "pp-didier", "ARRIVED", "c-eye", "s-fonkou"),
];
const DOCTORS = [
  { clinicianProfileId: "s-mbarga", clinicId: "c-med", givenName: "Esther", familyName: "Mbarga", specialty: "Paediatrics" },
  { clinicianProfileId: "s-fonkou", clinicId: "c-eye", givenName: "Grace", familyName: "Fonkou", specialty: "Ophthalmology" },
];

function respond({ visits = VISITS, clinics = UNITS, down = false } = {}) {
  api.mockImplementation(async (path: string) => {
    if (path === "/clinicians") return { clinicians: clinics.length ? DOCTORS : [] };
    if (path === "/clinics") return { clinics };
    if (path === "/appointment-types") return { appointmentTypes: [{ appointmentTypeId: "at-follow", name: "Follow-up consultation" }] };
    const [, of, what] = /^\/clinics\/([^/]+)\/(day|roster)\?date=/.exec(path) ?? [];
    if (what === "day") {
      if (down) throw new Error("down");
      return { appointments: visits.filter((v) => of === "all" || v.clinicId === of), patients: PATIENTS };
    }
    if (what === "roster")
      return {
        clinicians: DOCTORS.filter((d) => d.clinicId === of).map((d) => ({
          ...d,
          status: "ON_SHIFT",
          startsAt: "07:30",
          endsAt: "15:30",
          timeOff: [],
          visits: 1,
          load: 0.1,
        })),
      };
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

const WIDTH = window.innerWidth;
afterAll(() => vi.stubGlobal("innerWidth", WIDTH));
// An administrator lands on the overview first; after that this is their schedule.
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("innerWidth", 1440);
  sessionStorage.setItem("atria.overview", "1");
});

describe("every unit on one day", () => {
  const day = today();
  const rows = (visits: object[], clinics: object[] = UNITS) =>
    unitsOfDay(visits as unknown as Appointment[], clinics as unknown as Clinic[], day);

  it("puts the busiest first and the closed last, and counts no cancelled visit", () => {
    const found = rows(VISITS);
    expect(found.map((r) => r.unit.name)).toEqual(["Medical Unit", "Eye Unit", "Closed Unit"]);
    expect(found[0]).toMatchObject({ booked: 2, seen: 1, here: 0, hours: { start: "07:30", end: "15:30" } });
    expect(found[1]).toMatchObject({ booked: 1, seen: 0, here: 1 });
    expect(found[2]).toMatchObject({ booked: 0, hours: null });
  });

  it("flags what a unit has not recorded, and who has lost their time", () => {
    const [med] = rows([visit("a", -5, "pp-ama"), visit("b", 1, "pp-brice", "DISRUPTED")]);
    expect(med).toMatchObject({ check: 1, moves: 1 });
  });

  it("reads the opening hours of that weekday, the week starting on Monday", () => {
    const weekday = String((noonOf(day).getUTCDay() + 6) % 7);
    const [only] = rows([], [unit("c-one", "One", { [weekday]: { start: "08:00", end: "12:00" } })]);
    expect(only?.hours).toEqual({ start: "08:00", end: "12:00" });
  });
});

describe("the administrator's schedule", () => {
  it("fr_stf_01: reads the whole hospital's day, with every unit and patient named", async () => {
    respond();
    renderConsole(ADMIN);
    expect(await screen.findByText("2 to see")).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith(`/clinics/all/day?date=${today()}`);
    expect(screen.getByText("2 of 3 units open")).toBeInTheDocument();
    const units = within(screen.getByRole("list", { name: "Units" })).getAllByRole("button");
    expect(units[0]).toHaveTextContent(/Medical Unit.*2 visits.*1 seen/);
    expect(units[1]).toHaveTextContent(/Eye Unit.*1 here/);
    expect(units[2]).toHaveTextContent(/Closed Unit.*Closed/);
    const visits = within(screen.getByRole("list", { name: "Visits" })).getAllByRole("button");
    expect(visits[0]).toHaveTextContent(/Didier Foka.*Eye Unit.*Dr Grace Fonkou/);
  });

  it("offers nothing an administrator may not do", async () => {
    respond({ visits: [...VISITS, visit("e", -5, "pp-ama")] });
    renderConsole(ADMIN);
    await screen.findByRole("list", { name: "Visits" });
    expect(screen.getByText("No arrival recorded")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Book/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /arrived|came|not come/i })).not.toBeInTheDocument();
  });

  it("opens one unit with its doctors, one doctor's visits, and every unit again", async () => {
    respond();
    renderConsole(ADMIN);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Medical Unit/ }));
    expect(screen.getByTestId("where")).toHaveTextContent("/console?clinic=c-med");
    const doctors = await screen.findByRole("list", { name: "Doctors" });
    await user.click(within(doctors).getByRole("button", { name: /Dr Esther Mbarga/ }));
    expect(screen.getByTestId("where")).toHaveTextContent("clinician=s-mbarga");
    await user.click(screen.getByRole("button", { name: "Unit: Medical Unit" }));
    await user.click(await screen.findByRole("option", { name: "All units" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/console$/);
  });

  it("fr_vis_09: leads to the week, the month and the year with the same unit and doctor", async () => {
    respond();
    renderConsole(ADMIN, "/console?clinic=c-med&clinician=s-mbarga");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Show: Day" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Day", "Week", "Month", "Year"]);
    await user.click(screen.getByRole("option", { name: "Month" }));
    expect(screen.getByTestId("where")).toHaveTextContent(`/console/month?date=${today()}&clinic=c-med&clinician=s-mbarga`);
  });

  it("opens a linked unit even as the first page of the session", async () => {
    sessionStorage.clear();
    respond();
    renderConsole(ADMIN, "/console?clinic=c-eye");
    expect(await screen.findByRole("region", { name: "Eye Unit" })).toBeInTheDocument();
    // And "All units" from there stays on the schedule.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Unit: Eye Unit" }));
    await user.click(await screen.findByRole("option", { name: "All units" }));
    expect(await screen.findByRole("list", { name: "Units" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/console$/);
  });

  it("shows every unit when the address names one that is not there", async () => {
    respond();
    renderConsole(ADMIN, "/console?clinic=c-gone");
    expect(await screen.findByRole("list", { name: "Units" })).toBeInTheDocument();
  });

  it("finds a visit by its unit, and says so when nothing matches", async () => {
    respond();
    renderConsole(ADMIN);
    const user = userEvent.setup();
    await screen.findByRole("list", { name: "Visits" });
    const box = screen.getByRole("combobox", { name: "Patient, clinician or reference" });
    await user.type(box, "Eye");
    expect(within(screen.getByRole("list", { name: "Visits" })).getAllByRole("button")).toHaveLength(1);
    await user.clear(box);
    await user.type(box, "zzz");
    expect(await screen.findByText(/No visit on this day matches/)).toBeInTheDocument();
  });

  it("moves to another day, and back to today", async () => {
    respond();
    renderConsole(ADMIN);
    const user = userEvent.setup();
    await screen.findByRole("list", { name: "Visits" });
    await user.click(screen.getByRole("button", { name: "Next week" }));
    expect(api).toHaveBeenCalledWith(`/clinics/all/day?date=${shiftDate(today(), 7)}`);
    await user.click(await screen.findByRole("button", { name: "Today" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/console$/);
  });

  it("says what will appear on an empty day, in a hospital with no unit, and in a unit with no doctor", async () => {
    respond({ visits: [] });
    const first = renderConsole(ADMIN);
    expect(await screen.findByText("Today's visits will be listed here")).toBeInTheDocument();
    first.unmount();
    respond({ visits: [], clinics: [] });
    const second = renderConsole(ADMIN);
    expect(await screen.findByText("No units yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add a unit" })).toHaveAttribute("href", "/console/settings");
    second.unmount();
    respond({ visits: [] });
    renderConsole(ADMIN, "/console?clinic=c-closed");
    expect(await screen.findByText("No doctors in this unit yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add staff" })).toHaveAttribute("href", "/console/staff?create=1");
  });

  it("offers to read the day again when it could not be read", async () => {
    respond({ down: true });
    renderConsole(ADMIN);
    await screen.findByText("The day could not be loaded");
    respond();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Visits" })).toBeInTheDocument();
  });

  it("shows the units first on a phone, and the visits a tab away", async () => {
    vi.stubGlobal("innerWidth", 390);
    respond();
    renderConsole(ADMIN);
    const user = userEvent.setup();
    expect(await screen.findByRole("list", { name: "Units" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Visits" })).not.toBeInTheDocument();
    // The day is one line under its name, not a card over the list.
    expect(screen.getByText("2 to see, 2 of 3 units open")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Visits/ }));
    expect(screen.getByRole("list", { name: "Visits" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Units" })).not.toBeInTheDocument();
  });

  it("names the unit in the line and changes it from there on a phone", async () => {
    vi.stubGlobal("innerWidth", 390);
    respond();
    renderConsole(ADMIN, "/console?clinic=c-med");
    const user = userEvent.setup();
    expect(await screen.findByText("1 to see, 1 of 1 doctor working")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Unit: Medical Unit" }));
    await user.click(await screen.findByRole("option", { name: "All units" }));
    expect(await screen.findByText("2 to see, 2 of 3 units open")).toBeInTheDocument();
  });

  it("sends a patient to their own app", async () => {
    respond();
    renderConsole({ ...DESK, roles: ["PATIENT"], patientProfileId: "pp-1" }, "/console", "patient");
    expect(await screen.findByText("patient home")).toBeInTheDocument();
  });
});
