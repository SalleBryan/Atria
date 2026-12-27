import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, useLocation } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { mondayOf, shiftDate, today } from "./data";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  // The screens read whole lists through apiAll, which calls api from inside its module; route it to the stub.
  apiAll: (path: string) => api(path),
}));

const DESK = {
  personId: "p-desk",
  givenName: "Nadine",
  familyName: "Fotso",
  tenantId: "t-1",
  roles: ["RECEPTIONIST"],
  patientProfileId: null,
  staffId: "s-desk",
  clinicId: "c-akwa",
} as unknown as Me;
const ADMIN = { ...DESK, roles: ["TENANT_ADMIN"], staffId: "s-admin", clinicId: null } as Me;
const CLINICIAN = { ...DESK, roles: ["CLINICIAN"], staffId: "s-mbarga" } as Me;

const MONDAY = mondayOf(today());

/** A visit at a clinic-local time on a day of this week (0 is Monday). */
function visit(id: string, day: number, hour: number, clinician: string, state = "BOOKED") {
  const start = new Date(`${shiftDate(MONDAY, day)}T${String(hour).padStart(2, "0")}:00:00+01:00`);
  return {
    appointmentId: id,
    reference: `APT-${id}`,
    clinicId: "c-akwa",
    patientProfileId: `pp-${id}`,
    appointmentTypeId: "at-follow",
    clinicianProfileId: clinician,
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + 30 * 60000).toISOString(),
    state,
    channel: "WEB",
    bookedByRole: null,
    createdAt: "2026-01-01T09:00:00Z",
    version: 1,
  };
}

const WEEK = [
  visit("a", 0, 9, "s-mbarga"),
  visit("b", 2, 11, "s-nkoulou"),
  visit("c", 2, 11, "s-mbarga"),
  visit("d", 4, 14, "s-nkoulou", "CLINIC_CANCELLED"),
];
const NAMES = Object.fromEntries(
  WEEK.map((a) => [a.patientProfileId, { givenName: "Patient", familyName: a.appointmentId.toUpperCase() }]),
);

function respond(week: ReturnType<typeof visit>[] = WEEK) {
  api.mockImplementation(async (path: string) => {
    if (path === "/clinicians") {
      return {
        clinicians: [
          { clinicianProfileId: "s-mbarga", clinicId: "c-akwa", givenName: "Esther", familyName: "Mbarga" },
          { clinicianProfileId: "s-nkoulou", clinicId: "c-akwa", givenName: "Jean-Paul", familyName: "Nkoulou" },
        ],
      };
    }
    if (path === "/clinics") {
      const hours = Object.fromEntries([0, 1, 2, 3, 4].map((d) => [String(d), { start: "08:00", end: "17:00" }]));
      return { clinics: [{ clinicId: "c-akwa", name: "Medical Outpatient Unit", openingHours: hours }] };
    }
    if (path === "/appointment-types") return { appointmentTypes: [] };
    if (path.startsWith("/clinics/all/day?from=")) return { appointments: week, patients: NAMES };
    if (path.startsWith("/clinics/c-akwa/day?from=")) return { appointments: week, patients: NAMES };
    if (path.startsWith("/clinicians/s-mbarga/calendar")) {
      return { appointments: WEEK.filter((a) => a.clinicianProfileId === "s-mbarga"), patients: NAMES };
    }
    throw new Error(`unexpected ${path}`);
  });
}

function Where() {
  const { pathname, search } = useLocation();
  return <span data-testid="where">{pathname + search}</span>;
}

function renderWeek(me: Me, path = "/console/week") {
  const session = { state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
  return render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>{staffRoutes}</Routes>
          <Where />
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
}

const calendar = () => screen.getByRole("region", { name: "Calendar" });
const blocks = () => calendar().querySelectorAll("button.wk-visit");
const side = () => screen.getByRole("complementary", { name: "The week and its clinicians" });
/** A window of this width; the layout follows it (layout/fit.ts). */
const wide = (width: number) => vi.stubGlobal("innerWidth", width);

describe("Week view", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    wide(1440);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("fr_stf_01: the front desk's week is the clinic's seven days, asked for at once", async () => {
    respond();
    renderWeek(DESK);
    expect(await screen.findByRole("button", { name: /Patient A/ })).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith(`/clinics/c-akwa/day?from=${MONDAY}&to=${shiftDate(MONDAY, 6)}`);
    expect(api).not.toHaveBeenCalledWith(expect.stringContaining("/day?date="));
    expect(blocks()).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /^Unit/ })).not.toBeInTheDocument();
  });

  it("sets two visits at the same time side by side", async () => {
    respond();
    renderWeek(DESK);
    const b = await screen.findByRole("button", { name: /Patient B/ });
    const c = screen.getByRole("button", { name: /Patient C/ });
    expect(b.style.width).toContain("50%");
    expect(b.style.left).not.toEqual(c.style.left);
  });

  it("counts the visits there is no room for, and leads to their day", async () => {
    respond([visit("a", 2, 11, "s-mbarga"), visit("b", 2, 11, "s-nkoulou"), visit("c", 2, 11, "s-other")]);
    renderWeek(DESK);
    const more = await screen.findByRole("link", { name: /^2 more visits on Wednesday/ });
    expect(more).toHaveAttribute("href", `/console?date=${shiftDate(MONDAY, 2)}`);
    expect(blocks()).toHaveLength(1);
  });

  it("narrows to one clinician, counts only theirs, and shows everyone again", async () => {
    respond();
    renderWeek(DESK);
    await screen.findByRole("button", { name: /Patient A/ });
    const user = userEvent.setup();
    const card = within(side()).getByRole("button", { name: /Dr Esther Mbarga/ });
    await user.click(card);
    expect(blocks()).toHaveLength(2);
    expect(screen.getByRole("list", { name: "Week at a glance" })).toHaveTextContent("2 visits booked");
    expect(screen.getByTestId("where")).toHaveTextContent("clinician=s-mbarga");
    await user.click(within(side()).getByRole("button", { name: /Dr Esther Mbarga/ }));
    expect(blocks()).toHaveLength(4);
  });

  it("counts the week, cancellations apart, and how full each clinician is", async () => {
    respond();
    renderWeek(DESK);
    await screen.findByRole("button", { name: /Patient A/ });
    const glance = screen.getByRole("list", { name: "Week at a glance" });
    expect(glance).toHaveTextContent("3 visits booked");
    expect(glance).toHaveTextContent("1 cancelled");
    // One hour of the forty-five the unit is open.
    expect(within(side()).getByRole("meter", { name: "How full Dr Esther Mbarga's week is" })).toHaveAttribute("aria-valuenow", "2");
  });

  it("finds a visit by the patient's name, and says so when nobody matches", async () => {
    respond();
    renderWeek(DESK);
    await screen.findByRole("button", { name: /Patient A/ });
    const user = userEvent.setup();
    const box = screen.getByRole("combobox", { name: "Patient, clinician or reference" });
    await user.type(box, "APT-b");
    expect(blocks()).toHaveLength(1);
    await user.type(box, "zzz");
    expect(await screen.findByText(/No visit this week matches/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear the search" }));
    expect(blocks()).toHaveLength(4);
  });

  it("opens a visit from its block", async () => {
    respond();
    renderWeek(DESK);
    await userEvent.setup().click(await screen.findByRole("button", { name: /Patient A/ }));
    expect(screen.getByTestId("where")).toHaveTextContent("/console/visits/a");
  });

  it("fr_stf_01: a clinician's week is their own calendar, with nobody else to choose", async () => {
    respond();
    renderWeek(CLINICIAN);
    expect(await screen.findByRole("button", { name: /Patient A/ })).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith(`/clinicians/s-mbarga/calendar?from=${MONDAY}&to=${shiftDate(MONDAY, 6)}`);
    expect(api).not.toHaveBeenCalledWith(expect.stringContaining("/day?"));
    expect(within(side()).queryByRole("button")).not.toBeInTheDocument();
    expect(within(side()).getByRole("heading", { name: "How full your week is" })).toBeInTheDocument();
    expect(side()).not.toHaveTextContent("Mbarga");
  });

  it("an administrator reads every unit, chooses one, and keeps it on the way to the day", async () => {
    respond();
    renderWeek(ADMIN);
    await screen.findByRole("button", { name: /Patient A/ });
    expect(api).toHaveBeenCalledWith(`/clinics/all/day?from=${MONDAY}&to=${shiftDate(MONDAY, 6)}`);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Unit:/ }));
    await user.click(await screen.findByRole("option", { name: "Medical Outpatient Unit" }));
    await screen.findByRole("button", { name: /Patient A/ });
    expect(api).toHaveBeenCalledWith(`/clinics/c-akwa/day?from=${MONDAY}&to=${shiftDate(MONDAY, 6)}`);
    await user.click(screen.getByRole("button", { name: "Show: Week" }));
    await user.click(await screen.findByRole("option", { name: "Day" }));
    expect(screen.getByTestId("where")).toHaveTextContent(`/console?date=${today()}&clinic=c-akwa`);
  });

  it("says what will be here when nobody is booked, and offers only what the role may do", async () => {
    respond([]);
    const { unmount } = renderWeek(DESK);
    expect(await screen.findByText("Nobody is booked this week")).toBeInTheDocument();
    expect(within(calendar()).getByRole("link", { name: "Book a visit" })).toBeInTheDocument();
    expect(screen.queryByText(/^0/)).not.toBeInTheDocument();
    unmount();
    renderWeek(ADMIN);
    expect(await screen.findByText("Nobody is booked this week")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Book a visit" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See next week" })).toBeInTheDocument();
  });

  it("offers to try again when the week could not be read", async () => {
    respond();
    const answers = api.getMockImplementation() as (path: string) => Promise<unknown>;
    api.mockImplementation(async (path: string) => {
      if (path.includes("/day?from=")) throw new Error("offline");
      return answers(path);
    });
    renderWeek(DESK);
    expect(await screen.findByText("The week could not be loaded")).toBeInTheDocument();
    respond();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Patient A/ })).toBeInTheDocument();
  });

  it("names another week by its dates, and leads back to this one", async () => {
    wide(390);
    respond([]);
    renderWeek(DESK, "/console/week?date=2027-02-03");
    expect(await screen.findByRole("heading", { level: 1, name: /^1 to 7 Feb/ })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "This week" }));
    expect(screen.getByRole("heading", { level: 1, name: "This week" })).toBeInTheDocument();
  });

  it("puts a clinician's visits before how full their week is, on a phone", async () => {
    wide(390);
    respond();
    renderWeek(CLINICIAN, `/console/week?date=${MONDAY}`);
    const visits = await screen.findByRole("region", { name: "Calendar" });
    const full = screen.getByRole("region", { name: "How full your week is" });
    expect(visits.compareDocumentPosition(full) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Find a visit" })).not.toBeInTheDocument();
  });

  it("is a list day by day on a phone, from the day chosen on", async () => {
    wide(390);
    respond();
    renderWeek(DESK, `/console/week?date=${shiftDate(MONDAY, 2)}`);
    const wednesday = await screen.findByRole("region", { name: /^Wednesday/ });
    expect(within(wednesday).getAllByRole("listitem")).toHaveLength(2);
    expect(document.querySelector(".wk-grid")).toBeNull();
    // The title says which week, and the line under it what it comes to: no card stands before the visits.
    expect(screen.getByRole("heading", { level: 1, name: "This week" })).toBeInTheDocument();
    expect(screen.getByText(/, 3 visits booked, 1 cancelled$/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /^Monday/ })).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Earlier this week, 1 visit" }));
    expect(screen.getByRole("region", { name: /^Monday/ })).toHaveTextContent("Patient A");
    await user.click(screen.getByRole("button", { name: "Clinicians" }));
    expect(screen.getByRole("button", { name: /Dr Esther Mbarga/ })).toBeInTheDocument();
  });
});
