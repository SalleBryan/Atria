import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  apiAll: (path: string) => api(path),
}));

const MANAGER = {
  personId: "p-mgr",
  givenName: "Rodrigue",
  familyName: "Owona",
  tenantId: "t-1",
  roles: ["CLINIC_MANAGER"],
  patientProfileId: null,
  staffId: "s-mgr",
  clinicId: "u-med",
} as unknown as Me;
const DESK = { ...MANAGER, roles: ["RECEPTIONIST"] } as unknown as Me;

const WEEK = {
  clinicId: "u-med",
  clinicName: "Medical Unit",
  week: "2026-09-21",
  to: "2026-09-27",
  firstDay: "2026-09-19",
  booked: 10,
  attended: 6,
  noShow: 2,
  cancelled: 1,
  lateCancelled: 1,
  open: 0,
  attendance: 0.75,
  byChannel: [{ channel: "PHONE", booked: 4, attended: 3, noShow: 1, attendance: 0.75 }],
  byBookedBy: [
    { bookedBy: "PATIENT", booked: 6, attended: 4, noShow: 1, attendance: 0.8 },
    { bookedBy: "CLINICIAN", booked: 4, attended: 2, noShow: 1, attendance: 0.667 },
  ],
  byReminder: [{ reminder: "FAILED", booked: 2, attended: 1, noShow: 1, attendance: 0.5 }],
  ledger: {
    entries: 10,
    currency: "XAF",
    byEntitlement: [{ entitlement: "PARTIAL", entries: 1, amountMinor: 5000 }],
    byBand: [{ practice: "Specialist, first visit", entries: 6, amountMinor: 30000 }],
  },
};

const asked: string[] = [];

function respond() {
  asked.length = 0;
  api.mockImplementation(async (path: string) => {
    asked.push(path);
    if (path === "/clinicians") return { clinicians: [] };
    if (path === "/clinics") return { clinics: [{ clinicId: "u-med", name: "Medical Unit" }] };
    if (path === "/appointment-types") return { appointmentTypes: [] };
    if (path.startsWith("/clinics/u-med/day")) return { appointments: [], patients: {} };
    if (path.startsWith("/clinics/u-med/report")) return WEEK;
    throw new Error(`unexpected ${path}`);
  });
}

function renderAt(me: Me, at = "") {
  const session = { state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
  render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[`/console/reports${at}`]}>
          <Routes>
            {staffRoutes}
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
}

const width = window.innerWidth;
const statement = () => screen.findByRole("region", { name: "The period in short" });
const ADMIN = { ...MANAGER, roles: ["TENANT_ADMIN"], clinicId: null } as unknown as Me;
const HOSPITAL = {
  ...WEEK,
  clinicId: undefined,
  clinicName: undefined,
  units: [
    { clinicId: "u-eye", clinicName: "Eye Unit", booked: 0, attended: 0, noShow: 0, cancelled: 0, lateCancelled: 0, attendance: null },
    { clinicId: "u-med", clinicName: "Medical Unit", booked: 10, attended: 6, noShow: 2, cancelled: 1, lateCancelled: 1, attendance: 0.75 },
  ],
};
const EMPTY = { booked: 0, attended: 0, noShow: 0, cancelled: 0, lateCancelled: 0, firstDay: "2026-09-19", units: [] };
/** The administrator's reading of the hospital, and of the one unit there is. */
function respondHospital(hospital: unknown = HOSPITAL) {
  const unit = api.getMockImplementation()!;
  api.mockImplementation(async (path: string) => {
    if (!path.startsWith("/reports")) return unit(path);
    asked.push(path);
    return hospital;
  });
}

/** The line under the title, which opens what the report covers. */
const covers = () => screen.getByRole("button", { name: /Change what is shown$/ });
async function choose() {
  const user = userEvent.setup();
  await user.click(covers());
  return { user, sheet: await screen.findByRole("dialog", { name: "What to show" }) };
}

describe("Reports", () => {
  beforeEach(() => {
    respond();
    // Wide enough for the charts and the detail side by side.
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true, writable: true });
  });
  afterEach(() => Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true }));

  it("shows the unit's week (FR-MSR-01)", async () => {
    renderAt(MANAGER);
    const said = await statement();
    expect(within(said).getByText("6 of 8 patients came")).toBeInTheDocument();
    expect(within(said).getByText("75%")).toBeInTheDocument();
    expect(within(said).getByRole("meter", { name: "Attendance" })).toHaveAttribute("aria-valuenow", "75");
    const ended = screen.getByRole("region", { name: "How visits ended" });
    expect(within(ended).getByText("10 visits booked")).toBeInTheDocument();
    expect(within(ended).getByText("Cancelled late")).toBeInTheDocument();
    expect(within(ended).getByText("Did not come")).toBeInTheDocument();
    expect(asked.some((p) => p.startsWith("/clinics/u-med/report?week="))).toBe(true);
  });

  it("breaks attendance down by channel and reminder (FR-MSR-02)", async () => {
    renderAt(MANAGER);
    expect(within(await screen.findByRole("region", { name: "By how they booked" })).getByText("By phone")).toBeInTheDocument();
    expect(screen.getByText("Reminder failed")).toBeInTheDocument();
  });

  it("says who made the bookings, apart from how patients reached the unit", async () => {
    renderAt(MANAGER);
    const card = await screen.findByRole("region", { name: "Who booked" });
    expect(within(card).getByText("The patient")).toBeInTheDocument();
    expect(within(card).getByText("A clinician")).toBeInTheDocument();
    expect(within(card).getByText("4 booked, 2 came, 1 did not")).toBeInTheDocument();
  });

  it("shows the ledger as a record and claims no saving (FR-MSR-04, FR-MSR-07)", async () => {
    renderAt(MANAGER, "?show=fees");
    expect(await screen.findByText("Partial refund")).toBeInTheDocument();
    expect(screen.getByText(/The hospital makes the refunds itself/)).toBeInTheDocument();
    expect(document.body.textContent?.toLowerCase()).not.toMatch(/sav(ed|ing)/);
  });

  it("compares with the previous period and names no cause", async () => {
    api.mockImplementation(async (path: string) => {
      asked.push(path);
      if (path === "/clinicians") return { clinicians: [] };
      if (path === "/clinics") return { clinics: [{ clinicId: "u-med", name: "Medical Unit" }] };
      if (path === "/appointment-types") return { appointmentTypes: [] };
      if (path.startsWith("/clinics/u-med/day")) return { appointments: [], patients: {} };
      if (path.startsWith("/clinics/u-med/report")) {
        const change = (before: number, after: number) => ({ before, after, change: after - before });
        return path.includes("before=")
          ? {
              ...WEEK,
              comparison: {
                from: "2026-09-14",
                to: "2026-09-20",
                counts: {
                  booked: change(8, 10),
                  attended: change(5, 6),
                  noShow: change(3, 2),
                  cancelled: change(1, 1),
                  lateCancelled: change(0, 1),
                },
                attendance: { before: 0.625, after: 0.75, points: 12.5 },
              },
            }
          : WEEK;
      }
      throw new Error(`unexpected ${path}`);
    });
    renderAt(MANAGER);
    await statement();
    const { user, sheet } = await choose();
    await user.click(within(sheet).getByRole("switch", { name: "Compare with the week before" }));
    await user.click(within(sheet).getByRole("button", { name: "Show the report" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const card = await screen.findByRole("region", { name: "Beside the week before" });
    expect(await within(card).findByText("was 8, up 2")).toBeInTheDocument();
    expect(within(card).getByText("was 63%, up 12.5 points")).toBeInTheDocument();
    expect(asked.some((p) => p.includes("&before=2026-"))).toBe(true);
    expect(document.body.textContent?.toLowerCase()).not.toMatch(/because|due to|caused|sav(ed|ing)/);
  });

  it("shows what the general queue measured, with no cause or saving", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/clinicians") return { clinicians: [] };
      if (path === "/clinics") return { clinics: [{ clinicId: "u-med", name: "Medical Unit" }] };
      if (path === "/appointment-types") return { appointmentTypes: [] };
      if (path.startsWith("/clinics/u-med/day")) return { appointments: [], patients: {} };
      if (path.startsWith("/clinics/u-med/report")) {
        return {
          ...WEEK,
          queue: {
            tickets: 20,
            seen: 16,
            byChannel: { ONLINE: 12, WALK_IN: 8 },
            medianWaitMinutes: 75,
            medianConsultationMinutes: 24,
            arrivedInWindow: 10,
            promiseBreached: 3,
            medianBreachMinutes: 14,
            longestBreachMinutes: 40,
            bypassed: 2,
            urgent: 1,
            late: 2,
            doctorIdleWhileWaitingMinutes: 55,
          },
        };
      }
      throw new Error(`unexpected ${path}`);
    });
    renderAt(MANAGER, "?show=queue");
    const card = await screen.findByRole("region", { name: "The general queue" });
    expect(within(card).getByText("1 h 15 min")).toBeInTheDocument();
    expect(within(card).getByText("7 of 10 who arrived in it")).toBeInTheDocument();
    expect(within(card).getByText("55 min")).toBeInTheDocument();
    expect(within(card).getByText("Taken at the desk")).toBeInTheDocument();
    expect(card.textContent?.toLowerCase()).not.toMatch(/because|due to|caused|sav(ed|ing)|improv/);
  });

  it("shows no queue card for a unit with no queue", async () => {
    renderAt(MANAGER);
    await statement();
    expect(screen.queryByRole("button", { name: "Queue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "The general queue" })).not.toBeInTheDocument();
  });

  it("asks for the day, month and year the address names", async () => {
    renderAt(MANAGER, "?period=month&date=2026-10-14&compare=1");
    await statement();
    expect(asked).toContain("/clinics/u-med/report?date=2026-10-01&granularity=month&before=2026-09-01");
    expect(covers()).toHaveTextContent("October 2026");
    const { user, sheet } = await choose();
    await user.click(within(sheet).getByRole("radio", { name: "Year" }));
    await waitFor(() => expect(asked.at(-1)).toBe("/clinics/u-med/report?date=2026-01-01&granularity=year&before=2025-01-01"));
  });

  it("stops at the hospital's first day and at today, which the service would refuse to pass", async () => {
    renderAt(MANAGER, "?period=month&date=2026-09-20");
    await statement();
    expect(screen.getByRole("button", { name: "Previous period" })).toBeDisabled();
    renderAt(MANAGER, "?date=2999-01-01");
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Next period" }).at(-1)).toBeDisabled());
    expect(asked.some((p) => p.includes("2999"))).toBe(false);
  });

  it("keeps a manager to their own unit, whatever the address says", async () => {
    renderAt(MANAGER, "?clinic=u-other");
    await statement();
    const { sheet } = await choose();
    expect(within(sheet).queryByRole("button", { name: /^Unit/ })).not.toBeInTheDocument();
    expect(asked.some((p) => p.includes("u-other"))).toBe(false);
  });

  it("opens a unit's report from the hospital's (FR-MSR-01)", async () => {
    respondHospital();
    renderAt(ADMIN);
    const units = await screen.findByRole("list", { name: "Units" });
    expect(within(units).getByText("No visits")).toBeInTheDocument();
    await userEvent.setup().click(within(units).getByRole("button", { name: /Medical Unit/ }));
    await waitFor(() => expect(asked.at(-1)).toMatch(/^\/clinics\/u-med\/report\?week=/));
    await waitFor(() => expect(covers()).toHaveTextContent(/, Medical Unit$/));
    const { sheet } = await choose();
    expect(within(sheet).getByRole("button", { name: "Unit: Medical Unit" })).toBeInTheDocument();
  });

  it("reads a unit that is not there as every unit", async () => {
    respondHospital();
    renderAt(ADMIN, "?clinic=u-gone");
    await waitFor(() => expect(covers()).toHaveTextContent(/, every unit$/));
    await waitFor(() => expect(asked.at(-1)).toMatch(/^\/reports\?week=/));
  });

  it("has the charts as the first tab where there is no room beside them", async () => {
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
    renderAt(MANAGER);
    await statement();
    expect(screen.queryByRole("region", { name: "Who booked" })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Attendance" }));
    expect(screen.getByRole("region", { name: "Who booked" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "The period in short" })).not.toBeInTheDocument();
  });

  it("puts one unit's attendance under its charts on a tablet, with no tab for it", async () => {
    Object.defineProperty(window, "innerWidth", { value: 820, configurable: true, writable: true });
    renderAt(MANAGER);
    await statement();
    expect(screen.getByRole("region", { name: "Who booked" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Attendance" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fees" })).toBeInTheDocument();
  });

  it("says an empty period is empty, with no zeros and nothing to download", async () => {
    respondHospital(EMPTY);
    renderAt(ADMIN, "?period=day&date=2026-10-14");
    expect(await screen.findByText(/^No visits, Wednesday,? 14 October 2026/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download report" })).not.toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "See the day before" }));
    await waitFor(() => expect(asked.at(-1)).toBe("/reports?date=2026-10-13&granularity=day"));
  });

  it("says how many are booked before anybody was due, and no share of nothing", async () => {
    respondHospital({ ...HOSPITAL, booked: 4, attended: 0, noShow: 0, cancelled: 0, lateCancelled: 0, open: 4, attendance: null });
    renderAt(ADMIN);
    const said = await statement();
    expect(within(said).getByText("4")).toBeInTheDocument();
    expect(within(said).getByText("visits booked, none due yet")).toBeInTheDocument();
    expect(within(said).queryByRole("meter")).not.toBeInTheDocument();
    expect(screen.getByText("4 visits booked, 4 not closed yet")).toBeInTheDocument();
  });

  it("says when the report cannot be read, and tries again", async () => {
    let broken = true;
    const working = api.getMockImplementation()!;
    api.mockImplementation(async (path: string) => {
      if (broken && path.includes("/report?")) throw new Error("offline");
      return working(path);
    });
    renderAt(MANAGER);
    expect(await screen.findByText("The report could not be loaded")).toBeInTheDocument();
    broken = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await statement()).toBeInTheDocument();
  });

  it("offers the three files", async () => {
    renderAt(MANAGER);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Download report" }));
    const menu = await screen.findByRole("menu", { name: "Download report" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["PDFTo print or share", "ExcelSummary, units, channels, fees", "CSVPlain rows for any spreadsheet"]);
  });

  it("asks for nothing when a manager has no unit yet, and says why", async () => {
    renderAt({ ...MANAGER, clinicId: null } as unknown as Me);
    expect(await screen.findByText("You are not in a unit yet")).toBeInTheDocument();
    expect(asked.some((p) => p.includes("/report"))).toBe(false);
  });

  it("is not the front desk's", async () => {
    renderAt(DESK);
    expect(screen.queryByRole("link", { name: "Reports" })).not.toBeInTheDocument();
  });
});
