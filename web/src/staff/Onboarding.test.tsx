import { render, screen, within } from "@testing-library/react";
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

const ADMIN = {
  personId: "p-admin",
  givenName: "Admin",
  familyName: "One",
  tenantId: "t-1",
  roles: ["TENANT_ADMIN"],
  patientProfileId: null,
  staffId: "s-admin",
  clinicId: null,
} as unknown as Me;

const COMPLETE = {
  clinicId: "u-med",
  name: "Medical Unit",
  address: "Main road",
  phone: "+237600000001",
  openingHours: { mon: { start: "08:00", end: "16:00" } },
};
const BARE = { clinicId: "u-new", name: "New Unit", address: null, phone: null, openingHours: null };

function respond(patients: unknown[]) {
  api.mockImplementation(async (path: string) => {
    if (path === "/clinicians") return { clinicians: [{ clinicianProfileId: "c-1", clinicId: "u-med" }] };
    if (path === "/clinics") return { clinics: [COMPLETE, BARE] };
    if (path === "/appointment-types") {
      return { appointmentTypes: [{ appointmentTypeId: "t-1", name: "Consult", clinicIds: ["u-med"], feeAmountMinor: 5000 }] };
    }
    if (path === "/patients") return { results: patients };
    throw new Error(`unexpected ${path}`);
  });
}

function renderAt(me: Me, at = "") {
  const session = { state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
  render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[`/console/onboarding${at}`]}>
          <Routes>
            {staffRoutes}
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
}

describe("Set up a unit (B4)", () => {
  it("shows a finished unit as done", async () => {
    respond([{ patientProfileId: "pp-1" }]);
    renderAt(ADMIN, "?unit=u-med");
    const steps = await screen.findByRole("list", { name: "Steps" });
    expect(await screen.findByText("Everything is set up")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 }).closest("section")).toHaveAccessibleName("Medical Unit");
    expect(screen.getByRole("meter", { name: "Steps done" })).toHaveAttribute("aria-valuenow", "100");
    expect(within(steps).getAllByText("Done")).toHaveLength(5);
  });

  it("opens on a unit that still needs something, and says what", async () => {
    respond([]);
    renderAt(ADMIN);
    const steps = await screen.findByRole("list", { name: "Steps" });
    expect(screen.getByText("0 of 5 steps done")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "New Unit" })).toHaveTextContent("Not ready for bookings yet");
    expect(screen.getByText("Nothing can be booked here until a visit type is offered.")).toBeInTheDocument();
    expect(screen.getByText("Offer a visit type first.")).toBeInTheDocument();
    expect(within(steps).getAllByRole("link", { name: /Open Staff accounts/ })).toHaveLength(1);
  });

  it("changes unit from the menu", async () => {
    respond([]);
    const user = userEvent.setup();
    renderAt(ADMIN);
    await screen.findByRole("list", { name: "Steps" });
    await user.click(screen.getByRole("button", { name: /^Unit/ }));
    await user.click(await screen.findByRole("option", { name: /Medical Unit/ }));
    expect(await screen.findByText("4 of 5 steps done")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Medical Unit" })).toHaveTextContent("Patients can book here");
  });

  it("sends each step to the very thing to change", async () => {
    respond([]);
    renderAt(ADMIN, "?unit=u-new");
    const steps = await screen.findByRole("list", { name: "Steps" });
    expect(within(steps).getByRole("link", { name: /Unit details/ })).toHaveAttribute("href", "/console/settings?section=units&edit=u-new");
    expect(within(steps).getByRole("link", { name: /^Visit types/ })).toHaveAttribute("href", "/console/settings?section=types&edit=new");
  });

  it("does not call an unread register empty", async () => {
    const answers = (path: string) => {
      if (path === "/patients") throw new Error("offline");
      if (path === "/clinics") return { clinics: [COMPLETE] };
      return { clinicians: [], appointmentTypes: [] };
    };
    api.mockImplementation(async (path: string) => answers(path));
    renderAt(ADMIN);
    expect(await screen.findByText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(/The register could not be read/)).toBeInTheDocument();
  });

  it("offers the first unit in a new hospital", async () => {
    api.mockImplementation(async (path: string) =>
      path === "/patients" ? { results: [] } : { clinics: [], clinicians: [], appointmentTypes: [] },
    );
    renderAt(ADMIN);
    expect(await screen.findByText("No units yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add the first unit" })).toHaveAttribute("href", "/console/settings?section=units&edit=new");
  });

  it("says when the units cannot be read, and tries again", async () => {
    let broken = true;
    respond([]);
    const working = api.getMockImplementation()!;
    api.mockImplementation(async (path: string) => {
      if (broken) throw new Error("offline");
      return working(path);
    });
    const user = userEvent.setup();
    renderAt(ADMIN);
    expect(await screen.findByText("The units could not be loaded")).toBeInTheDocument();
    broken = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Steps" })).toBeInTheDocument();
  });

  it("is the administrator's", async () => {
    respond([]);
    renderAt({ ...ADMIN, roles: ["RECEPTIONIST"], clinicId: "u-med" } as unknown as Me);
    await screen.findAllByRole("link", { name: "Schedule" });
    expect(screen.queryByRole("heading", { name: "Set up a unit" })).not.toBeInTheDocument();
  });
});
