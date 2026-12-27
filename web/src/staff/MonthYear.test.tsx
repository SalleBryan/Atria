import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, useLocation } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { shiftDate } from "./data";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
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
  clinicId: "c-med",
} as unknown as Me;
const ADMIN = { ...DESK, roles: ["TENANT_ADMIN"], staffId: "s-admin", clinicId: null } as Me;
const CLINICIAN = { ...DESK, roles: ["CLINICIAN"], staffId: "s-mbarga" } as Me;

type Booked = Record<string, number>;

/** Weekdays open from 08:00 to 16:00; `booked` visits of half an hour on the dates given. */
function days(path: string, booked: Booked) {
  const asked = new URLSearchParams(path.split("?")[1]);
  const found = [];
  for (let date = asked.get("from") as string; date <= (asked.get("to") as string); date = shiftDate(date, 1)) {
    const weekend = [0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());
    const count = booked[date] ?? 0;
    found.push({ date, booked: count, cancelled: 0, minutes: count * 30, openMinutes: weekend ? 0 : 480 });
  }
  return { days: found };
}

function respond(booked: Record<string, Booked>, { units = 2, fail = false } = {}) {
  api.mockImplementation(async (path: string) => {
    if (path === "/clinicians")
      return { clinicians: [{ clinicianProfileId: "s-mbarga", clinicId: "c-med", givenName: "Esther", familyName: "Mbarga" }] };
    if (path === "/clinics")
      return {
        clinics: [
          { clinicId: "c-med", name: "Medical Unit", openingHours: {} },
          { clinicId: "c-eye", name: "Eye Unit", openingHours: {} },
        ].slice(0, units),
      };
    if (path === "/appointment-types") return { appointmentTypes: [] };
    const asked = path.match(/^\/(?:clinics|clinicians)\/([^/]+)\/days\?/);
    if (asked && fail) throw new Error("down");
    if (asked) return days(path, booked[asked[1] as string] ?? {});
    throw new Error(`unexpected ${path}`);
  });
}

function Where() {
  const { pathname, search } = useLocation();
  return <span data-testid="where">{pathname + search}</span>;
}

function open(me: Me, path: string) {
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
const askedFor = () => api.mock.calls.map(([path]) => path as string).filter((path) => path.includes("/days?"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("innerWidth", 1440);
});
afterEach(() => vi.unstubAllGlobals());

describe("The month", () => {
  it("fr_vis_09: shades each day by how full it is, and a day opens the day", async () => {
    respond({ "c-med": { "2026-03-02": 2, "2026-03-03": 14 } });
    open(DESK, "/console/month?date=2026-03-10");
    const busy = await screen.findByRole("link", { name: "Tuesday, 3 March 2026: 14 visits, 88% full. Open the day" });
    expect(screen.getByRole("heading", { level: 1, name: "March 2026" })).toBeInTheDocument();
    expect(busy).toHaveClass("mo-4");
    expect(busy).toHaveAttribute("href", "/console?date=2026-03-03");
    expect(screen.getByRole("link", { name: /^Monday, 2 March 2026: 2 visits, 13% full/ })).toHaveClass("mo-1");
    expect(screen.getByRole("link", { name: /^Wednesday, 4 March 2026: No visits/ })).toHaveClass("mo-0");
    expect(screen.getByRole("link", { name: /^Sunday, 1 March 2026: Closed/ })).toHaveClass("mo-closed");
    expect(askedFor()).toEqual(["/clinics/c-med/days?from=2026-03-01&to=2026-03-31"]);
  });

  it("says how full the month is, on what basis, and its busiest day", async () => {
    respond({ "c-med": { "2026-03-02": 2, "2026-03-03": 14 } });
    open(DESK, "/console/month?date=2026-03-10");
    const side = await screen.findByRole("complementary", { name: "Month at a glance" });
    expect(side).toHaveTextContent("16 visits booked");
    // 480 minutes booked of 22 weekdays of 8 hours.
    expect(within(side).getByRole("meter")).toHaveAttribute("aria-valuenow", "5");
    expect(side).toHaveTextContent("Time booked, out of the opening hours");
    expect(within(side).getByRole("link", { name: /Busiest day/ })).toHaveAttribute("href", "/console?date=2026-03-03");
  });

  it("goes to the months around it, and back", async () => {
    respond({ "c-med": { "2026-03-02": 2, "2026-02-03": 1 } });
    open(DESK, "/console/month?date=2026-03-10");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Previous month" }));
    expect(await screen.findByRole("heading", { level: 1, name: "February 2026" })).toBeInTheDocument();
    expect(askedFor().at(-1)).toBe("/clinics/c-med/days?from=2026-02-01&to=2026-02-28");
    await user.click(screen.getByRole("button", { name: "This month" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/console\/month$/);
    expect(screen.queryByRole("button", { name: "This month" })).not.toBeInTheDocument();
  });

  it("adds every unit up for an administrator, who may choose one unit or one clinician", async () => {
    respond({ "c-med": { "2026-03-03": 4 }, "c-eye": { "2026-03-03": 5 }, "s-mbarga": { "2026-03-03": 1 } });
    open(ADMIN, "/console/month?date=2026-03-10");
    expect(await screen.findByRole("link", { name: /^Tuesday, 3 March 2026: 9 visits, 28% full/ })).toBeInTheDocument();
    expect(askedFor()).toHaveLength(2);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Unit: All units" }));
    await user.click(await screen.findByRole("option", { name: "Eye Unit" }));
    expect(await screen.findByRole("link", { name: /^Tuesday, 3 March 2026: 5 visits/ })).toHaveAttribute(
      "href",
      "/console?date=2026-03-03&clinic=c-eye",
    );
    await user.click(screen.getByRole("button", { name: "Unit: Eye Unit" }));
    await user.click(await screen.findByRole("option", { name: "Medical Unit" }));
    await user.click(await screen.findByRole("button", { name: "Clinician: All clinicians" }));
    await user.click(await screen.findByRole("option", { name: /Dr Esther Mbarga/ }));
    expect(await screen.findByRole("link", { name: /^Tuesday, 3 March 2026: 1 visit,/ })).toBeInTheDocument();
    expect(askedFor().at(-1)).toMatch(/^\/clinicians\/s-mbarga\/days/);
  });

  it("fr_stf_01: a clinician reads their own, with nobody to choose", async () => {
    respond({ "s-mbarga": { "2026-03-03": 3 } });
    open(CLINICIAN, "/console/month?date=2026-03-10&clinician=s-other");
    expect(await screen.findByRole("link", { name: /^Tuesday, 3 March 2026: 3 visits/ })).toBeInTheDocument();
    expect(askedFor()).toEqual(["/clinicians/s-mbarga/days?from=2026-03-01&to=2026-03-31"]);
    expect(screen.queryByRole("button", { name: /^(Unit|Clinician):/ })).not.toBeInTheDocument();
  });
});

describe("The year", () => {
  it("fr_vis_09: is twelve months, each opening its own", async () => {
    respond({ "c-med": { "2026-03-03": 4 } });
    open(DESK, "/console/year?date=2026-03-10");
    const march = await screen.findByRole("link", { name: "March: 4 visits, 1% full. Open the month" });
    expect(march).toHaveAttribute("href", "/console/month?date=2026-03-01");
    expect(screen.getAllByRole("link", { name: /Open the month/ })).toHaveLength(12);
    expect(screen.getByRole("link", { name: "April: No visits. Open the month" })).toBeInTheDocument();
    expect(march.querySelectorAll(".mo-squares i")).toHaveLength(31);
    expect(askedFor()).toEqual(["/clinics/c-med/days?from=2026-01-01&to=2026-12-31"]);
  });
});

describe("With nothing to show", () => {
  it("says what will be here, and offers only what the role may do", async () => {
    respond({});
    const desk = open(DESK, "/console/month?date=2026-03-10");
    expect(await screen.findByText("Nobody is booked this month")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Book a visit" })).toHaveAttribute("href", "/console/book");
    desk.unmount();
    const doctor = open(CLINICIAN, "/console/year?date=2026-03-10");
    expect(await screen.findByText("Nobody is booked with you this year")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See your hours" })).toBeInTheDocument();
    doctor.unmount();
    open(DESK, "/console/month?date=2026-03-10&clinician=s-mbarga");
    expect(await screen.findByText("Nobody is booked with Dr Esther Mbarga this month")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Show every clinician" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/console/month?date=2026-03-10");
  });

  it("sends an administrator with no unit yet to open one", async () => {
    respond({}, { units: 0 });
    open(ADMIN, "/console/year");
    expect(await screen.findByText("Once a unit is open, its days appear here, shaded by how full each one is.")).toBeInTheDocument();
    expect(askedFor()).toHaveLength(0);
  });

  it("says when it cannot be read, and tries again", async () => {
    respond({}, { fail: true });
    open(DESK, "/console/month?date=2026-03-10");
    expect(await screen.findByText("The month could not be loaded")).toBeInTheDocument();
    respond({ "c-med": { "2026-03-03": 4 } });
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /^Tuesday, 3 March 2026: 4 visits/ })).toBeInTheDocument();
  });
});
