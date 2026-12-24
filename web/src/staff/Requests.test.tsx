/** The requests that wait for an answer (FR-STF-15). */

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { ApiError, type Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { today } from "./data";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  apiAll: (path: string) => api(path),
}));
const tier = vi.hoisted(() => ({ now: "desktop" }));
vi.mock("../layout/fit", async (original) => ({ ...(await original<typeof import("../layout/fit")>()), useTier: () => tier.now }));

const person = (role: string, staffId: string) =>
  ({
    personId: `p-${staffId}`,
    givenName: "Emmanuel",
    familyName: "Ekane",
    email: null,
    phoneE164: null,
    languages: ["en"],
    channels: [],
    roles: [role],
    patientProfileId: null,
    staffId,
    clinicId: "u-surg",
    tenantId: "t-1",
    missing: [],
    version: 1,
  }) as unknown as Me;
const SURGEON = person("CLINICIAN", "s-ekane");
const MANAGER = person("CLINIC_MANAGER", "s-manager");

const doctorOf = (id: string, familyName: string, clinicId = "u-surg") => ({
  clinicianProfileId: id,
  clinicId,
  title: "Dr",
  givenName: "Ada",
  familyName,
  specialty: "Surgery",
});
const request = (n: number, note: string | null) => ({
  appointmentId: `a-${n}`,
  reference: `APT-${n}`,
  clinicId: "u-surg",
  patientProfileId: `pp-${n}`,
  appointmentTypeId: "at-minor",
  clinicianProfileId: null,
  state: "REQUESTED",
  requestNote: note,
  createdAt: new Date(Date.now() - (5 - n) * 86_400_000).toISOString(),
});
const SLOT = { startAt: `${today()}T13:00:00Z`, endAt: `${today()}T14:00:00Z` };

type Sent = { method?: string; json?: Record<string, unknown> };
let waiting: ReturnType<typeof request>[];
let answer: () => unknown;
const sent = () => api.mock.calls.filter(([, init]) => init?.method).map(([path, init]) => ({ path, json: init.json }));

beforeEach(() => {
  vi.clearAllMocks();
  tier.now = "desktop";
  waiting = [request(1, "A cyst"), request(2, null)];
  answer = () => {
    waiting = waiting.slice(1);
    return {};
  };
  api.mockImplementation(async (path: string, init?: Sent) => {
    if (init?.method) return answer();
    if (path === "/clinicians")
      return { clinicians: [doctorOf("s-ekane", "Ekane"), doctorOf("s-ngwa", "Ngwa"), doctorOf("s-bello", "Bello", "u-med")] };
    if (path === "/clinics") return { clinics: [{ clinicId: "u-surg", name: "Surgical Unit" }] };
    if (path === "/appointment-types")
      return {
        appointmentTypes: [
          {
            appointmentTypeId: "at-minor",
            name: "Minor procedure",
            serviceLine: "PROCEDURE",
            durationUnits: 6,
            clinicIds: ["u-surg"],
            bookableBy: "STAFF",
          },
        ],
      };
    if (path === "/clinics/u-surg/requests")
      return {
        count: waiting.length,
        appointments: waiting,
        patients: { "pp-1": { givenName: "Herve", familyName: "Kamga" }, "pp-2": { givenName: "Ines", familyName: "Beyala" } },
      };
    if (path.includes("/slots")) return { days: { [today()]: [SLOT] } };
    throw new Error(`unexpected ${path}`);
  });
});

function open(me: Me, at = "/console/requests") {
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
  return userEvent.setup();
}
const here = () => screen.findByRole("region", { name: "This request" });

describe("procedure requests (FR-STF-15)", () => {
  it("fr_stf_15: opens on the one that has waited longest and places it with a doctor and a time", async () => {
    const user = open(SURGEON);
    expect(within(await here()).getByRole("heading", { name: "Herve Kamga" })).toBeInTheDocument();
    expect(screen.getByText("A cyst")).toBeInTheDocument();
    await user.click(await screen.findByRole("radio", { name: "14:00" }));
    await user.click(screen.getByRole("button", { name: "Place it" }));
    expect(sent()).toEqual([
      { path: "/appointments/a-1/place", json: { clinicianProfileId: "s-ekane", startAt: SLOT.startAt, durationUnits: 6 } },
    ]);
    expect(await screen.findByText(/Herve Kamga is asked to confirm/)).toBeInTheDocument();
    // The next one takes its place.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Ines Beyala" })).toBeInTheDocument());
    expect(screen.getByText("They left no note.")).toBeInTheDocument();
  });

  it("fr_stf_15: nothing is sent before a time is chosen", async () => {
    const user = open(SURGEON);
    await screen.findByRole("radio", { name: "14:00" });
    await user.click(screen.getByRole("button", { name: "Place it" }));
    expect(sent()).toEqual([]);
  });

  it("fr_stf_15: a surgeon places only with themselves", async () => {
    open(SURGEON);
    await here();
    expect(screen.queryByRole("button", { name: /^Doctor:/ })).not.toBeInTheDocument();
  });

  it("fr_stf_15: a manager is offered only the unit's doctors", async () => {
    const user = open(MANAGER);
    await user.click(await screen.findByRole("button", { name: /^Doctor:/ }));
    const offered = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(offered).toHaveLength(2);
    expect(offered.join()).not.toContain("Bello");
  });

  it("fr_stf_15: declines with a reason, which the patient reads", async () => {
    const user = open(SURGEON);
    await here();
    await user.click(screen.getByRole("button", { name: "Decline" }));
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Decline" }));
    expect(sent()).toEqual([]);
    await user.type(within(sheet).getByRole("textbox", { name: "Reason" }), "Needs a review first");
    await user.click(within(sheet).getByRole("button", { name: "Decline" }));
    expect(sent()).toEqual([{ path: "/appointments/a-1/decline", json: { reason: "Needs a review first" } }]);
    expect(await screen.findByText(/Herve Kamga is told why/)).toBeInTheDocument();
  });

  it("fr_stf_15: a refusal keeps the reason that was typed", async () => {
    answer = () => {
      throw new ApiError(500, "something went wrong");
    };
    const user = open(SURGEON);
    await here();
    await user.click(screen.getByRole("button", { name: "Decline" }));
    const sheet = screen.getByRole("dialog");
    await user.type(within(sheet).getByRole("textbox", { name: "Reason" }), "Needs a review first");
    await user.click(within(sheet).getByRole("button", { name: "Decline" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("Nothing was changed.");
    expect(within(sheet).getByRole("textbox", { name: "Reason" })).toHaveValue("Needs a review first");
  });

  it("fr_stf_15: a time that has just gone is said, and the times are read again", async () => {
    answer = () => {
      throw new ApiError(409, "that time is no longer free, or the request was placed already");
    };
    const user = open(SURGEON);
    await user.click(await screen.findByRole("radio", { name: "14:00" }));
    await user.click(screen.getByRole("button", { name: "Place it" }));
    expect(await screen.findByText(/That time has just gone/)).toBeInTheDocument();
    expect(await screen.findByRole("radio", { name: "14:00" })).not.toBeChecked();
  });

  it("fr_stf_15: an answer that never came is not called a failure, nor said of the next request", async () => {
    answer = () => {
      waiting = waiting.slice(1);
      throw new ApiError(0, "Atria could not be reached.", undefined, true);
    };
    const user = open(SURGEON);
    await user.click(await screen.findByRole("radio", { name: "14:00" }));
    await user.click(screen.getByRole("button", { name: "Place it" }));
    await screen.findByRole("heading", { name: "Ines Beyala" });
    expect(screen.getByText(/it may have been placed/)).toBeInTheDocument();
    expect(within(await here()).queryByText(/it may have been placed/)).not.toBeInTheDocument();
  });

  it("fr_stf_15: a phone opens one request at a time and comes back to the list", async () => {
    tier.now = "mobile";
    const user = open(SURGEON);
    await user.click(await screen.findByRole("button", { name: /Ines Beyala/ }));
    expect(within(await here()).getByRole("heading", { name: "Ines Beyala" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to the requests" }));
    expect(await screen.findByRole("button", { name: /Herve Kamga/ })).toBeInTheDocument();
  });

  it("fr_stf_15: says when nothing waits", async () => {
    waiting = [];
    open(SURGEON);
    expect(await screen.findByText("No requests are waiting")).toBeInTheDocument();
  });

  it("is not the front desk's page", () => {
    open(person("RECEPTIONIST", "s-desk"));
    expect(screen.queryByRole("heading", { name: "Requests" })).not.toBeInTheDocument();
  });
});
