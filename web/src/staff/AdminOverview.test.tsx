import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, useLocation } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import type { AppointmentType, Clinic, Clinician } from "../patient/data";
import { today } from "./data";
import { type Capacity, deliveredOf, endingsOf, hospitalNeeds, lacksOf, messageDays, tickOf } from "./hospitalView";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  // The screens read whole lists through apiAll, which calls api from inside its module; route it to the stub.
  apiAll: (path: string) => api(path),
}));

const GONE = {
  clinicianProfileId: "s-bella",
  clinicianName: "Hortense Bella",
  clinicId: "c-med",
  booked: 3,
  firstStartAt: "2027-01-05T08:00:00Z",
};
const ADMIN = {
  personId: "p-admin",
  givenName: "Sandrine",
  familyName: "Eyenga",
  tenantId: "t-1",
  roles: ["TENANT_ADMIN"],
  patientProfileId: null,
  staffId: "s-admin",
  clinicId: null,
  phoneVerified: true,
  languages: [],
  permissions: {},
  landing: [],
} as unknown as Me;

const unit = (clinicId: string, name: string, over: Partial<Clinic> = {}): Clinic => ({
  clinicId,
  name,
  address: "Main road",
  phone: "+12025550147",
  openingHours: { "0": { start: "07:30", end: "15:30" } },
  ...over,
});
const EYE = unit("c-eye", "Eye Unit");
const MEDICAL = unit("c-med", "Medical Unit");
const TYPES = [{ appointmentTypeId: "at-1", name: "Follow-up", clinicIds: null, feeAmountMinor: 3000 }] as unknown as AppointmentType[];
const DOCTORS = [
  { clinicianProfileId: "s-tabi", clinicId: "c-med", givenName: "Ernest", familyName: "Tabi" },
  { clinicianProfileId: "s-manga", clinicId: "c-eye", givenName: "Paul", familyName: "Manga" },
] as unknown as Clinician[];
const BUSY: Capacity = {
  leave: [
    { clinicianProfileId: "s-tabi", clinicianName: "Ernest Tabi", clinicId: "c-med", from: "2026-12-28", to: "2027-01-01", booked: 14 },
    { clinicianProfileId: "s-manga", clinicianName: "Paul Manga", clinicId: "c-eye", from: "2026-12-28", to: "2026-12-28", booked: 0 },
  ],
  uncovered: [{ clinicId: "c-eye", clinicName: "Eye Unit", dates: ["2027-01-01"] }],
};
const UNMANAGED = [{ clinicId: "c-eye", clinicName: "Eye Unit" }];
const QUIET: Capacity = { leave: [], uncovered: [] };
const change = (id: string, actorRole: string, action: string) => ({
  auditEntryId: id,
  occurredAt: "2026-12-19T11:57:00Z",
  actorName: actorRole === "TENANT_ADMIN" ? "Sandrine Eyenga" : "Nadine Fotso",
  actorRole,
  action,
  kind: "WRITE",
  flags: [],
});

function respond({
  clinics = [EYE, MEDICAL],
  capacity = BUSY,
  failed = 2,
  awaiting = 4,
  report = {
    booked: 100,
    attended: 60,
    noShow: 10,
    cancelled: 4,
    lateCancelled: 1,
    units: [
      { clinicId: "c-eye", booked: 20, attended: 0, noShow: 0, cancelled: 0, lateCancelled: 0 },
      { clinicId: "c-med", booked: 80, attended: 60, noShow: 10, cancelled: 4, lateCancelled: 1 },
    ],
  },
  entries = [change("au-1", "TENANT_ADMIN", "settings.fee_band"), change("au-2", "RECEPTIONIST", "appointment.cancel")],
  down = [] as string[],
} = {}) {
  api.mockImplementation(async (path: string) => {
    if (down.some((part) => path.startsWith(part))) throw new Error("down");
    if (path === "/clinics") return { clinics };
    if (path === "/clinicians") return { clinicians: clinics.length ? DOCTORS : [] };
    if (path === "/appointment-types") return { appointmentTypes: clinics.length ? TYPES : [] };
    if (path === "/capacity") return capacity;
    if (path === "/reports") return report;
    if (path.startsWith("/admin/staff")) return { facets: { status: { active: 46, awaiting, suspended: 3 } } };
    // The service keeps to the role asked for, before it counts out a page.
    if (path.startsWith("/audit")) {
      const role = new URLSearchParams(path.split("?")[1]).get("role");
      return { entries: entries.filter((e) => !role || e.actorRole === role) };
    }
    if (path.startsWith("/messages/delivery"))
      return {
        days: [
          {
            day: today(),
            email: { attempted: 10, delivered: 9, failed: 1, bounced: 1 },
            sms: { attempted: 20, delivered: 19, failed: 1 },
          },
        ],
        unreached: { visits: failed, day: failed ? "2026-12-22" : null },
      };
    throw new Error(`unexpected ${path}`);
  });
}

function Where() {
  const { pathname, search } = useLocation();
  return <span data-testid="where">{pathname + search}</span>;
}
function show(at = "/console/overview", me = ADMIN) {
  return render(
    <LanguageProvider>
      <SessionContext.Provider
        value={{ state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() } as never}
      >
        <MemoryRouter initialEntries={[at]}>
          <Routes>{staffRoutes}</Routes>
          <Where />
        </MemoryRouter>
      </SessionContext.Provider>
    </LanguageProvider>,
  );
}

const WIDTH = window.innerWidth;
afterAll(() => vi.stubGlobal("innerWidth", WIDTH));
beforeEach(() => {
  vi.stubGlobal("innerWidth", 1440);
  api.mockReset();
  sessionStorage.clear();
});

describe("what the hospital asks of its administrator", () => {
  it("adr_0032: names a unit whose doctors have no manager to set their hours", async () => {
    respond({ capacity: { ...QUIET, unmanaged: UNMANAGED } });
    show();
    expect(await screen.findByText("Eye Unit has no unit manager")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open staff accounts" })).toHaveAttribute("href", "/console/staff");
  });

  it("puts what takes away a patient's visit first, and leaves out leave with nobody booked", () => {
    const needs = hospitalNeeds({
      capacity: BUSY,
      unreached: { visits: 2, day: "2026-12-22" },
      directory: { clinics: [unit("c-new", "New Unit", { phone: null })], clinicians: [], types: [] },
      awaiting: 4,
    });
    expect(needs.map((n) => n.id)).toEqual(["leave", "cover", "messages", "setup", "accounts"]);
  });

  it("puts a doctor who has gone, with patients still booked, before one who is away", () => {
    const needs = hospitalNeeds({ capacity: { ...BUSY, left: [GONE] }, unreached: null, directory: null, awaiting: 0 });
    expect(needs.map((n) => n.id)).toEqual(["left", "leave", "cover"]);
  });

  it("asks nothing when nothing is wrong, or nothing has been read", () => {
    const directory = { clinics: [EYE, MEDICAL], clinicians: DOCTORS, types: TYPES };
    expect(hospitalNeeds({ capacity: QUIET, unreached: { visits: 0, day: null }, directory, awaiting: 0 })).toEqual([]);
    expect(hospitalNeeds({ capacity: null, unreached: { visits: 0, day: null }, directory: null, awaiting: 0 })).toEqual([]);
  });

  it("says what a unit still lacks", () => {
    expect(lacksOf(EYE, { clinicians: DOCTORS, types: TYPES })).toEqual([]);
    expect(lacksOf(unit("c-new", "New", { openingHours: {} }), { clinicians: [], types: [] })).toEqual([
      "details",
      "types",
      "fees",
      "doctors",
    ]);
    const unpriced = [{ ...TYPES[0], feeAmountMinor: null }] as unknown as AppointmentType[];
    expect(lacksOf(EYE, { clinicians: DOCTORS, types: unpriced })).toEqual(["fees"]);
  });

  it("says what share of the messages arrived, both channels together (FR-ADM-01)", () => {
    const email = { attempted: 10, delivered: 8, failed: 2, bounced: 2 };
    const sms = { attempted: 5, delivered: 4, failed: 1 };
    const days = ["2026-12-20", "2026-12-21", "2026-12-22"].map((day) => ({ day, email, sms }));
    expect(deliveredOf({ days })).toEqual({ sent: 45, share: 0.8 });
    expect(deliveredOf({ days: [] })).toBeNull();
    expect(deliveredOf(null)).toBeNull();
  });

  it("splits a week's visits by how they ended, with nothing lost and nothing below zero", () => {
    const ends = endingsOf({ booked: 100, attended: 60, noShow: 10, cancelled: 4, lateCancelled: 1 });
    expect(ends).toEqual({ attended: 60, cancelled: 5, noShow: 10, open: 25 });
    expect(endingsOf({ booked: 1, attended: 2, noShow: 0, cancelled: 0, lateCancelled: 0 }).open).toBe(0);
  });

  it("adds both channels for each day, and keeps what no carrier confirmed apart", () => {
    const email = { attempted: 10, delivered: 9, failed: 1, bounced: 1 };
    const sms = { attempted: 20, delivered: 12, failed: 2 };
    expect(messageDays({ days: [{ day: "2026-12-22", email, sms }] })).toEqual([
      { day: "2026-12-22", sent: 30, delivered: 21, failed: 3, waiting: 6 },
    ]);
  });

  it("tops the axis with a round number that has a whole half", () => {
    expect([0, 1, 3, 10, 11, 17, 101, 1300].map(tickOf)).toEqual([2, 2, 4, 10, 12, 20, 120, 1600]);
  });
});

describe("the administrator's page", () => {
  it("says how the week is going and lists the units, the busiest first", async () => {
    respond();
    show();
    expect(await screen.findByRole("heading", { name: "60 of 70 patients came" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Units" }));
    const units = await screen.findByRole("list", { name: "Units" });
    const links = within(units).getAllByRole("link");
    expect(links[0]).toHaveTextContent(/Medical Unit.*80 visits.*60 of 70 came/);
    expect(links[0]).toHaveAttribute("href", "/console?clinic=c-med");
    // Nobody was due there yet: no share, rather than none of none.
    expect(links[1]).toHaveTextContent(/Eye Unit.*No doctor Fri 1 Jan.*20 visits/);
    expect(links[1]).not.toHaveTextContent("came");
  });

  it("leads from each need to where it is put right", async () => {
    respond();
    show();
    expect(await screen.findByText("Dr Ernest Tabi is away next week")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See their visits" })).toHaveAttribute(
      "href",
      "/console/week?date=2026-12-28&clinic=c-med&clinician=s-tabi",
    );
    expect(await screen.findByText("Eye Unit has a day with no doctor")).toBeInTheDocument();
    expect(await screen.findByText("2 coming visits with a failed message")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See messages" })).toHaveAttribute("href", "/console/messages?date=2026-12-22&show=FAILED");
    expect(await screen.findByText("4 people have not signed in yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See who" })).toHaveAttribute("href", "/console/staff?status=awaiting");
    expect(screen.queryByText(/Paul Manga/)).not.toBeInTheDocument();
  });

  it("names a doctor whose account stopped while patients are booked", async () => {
    respond({ capacity: { ...QUIET, left: [GONE] } });
    show();
    expect(await screen.findByText("Dr Hortense Bella left with patients booked")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See their visits" })).toHaveAttribute(
      "href",
      "/console/week?date=2027-01-05&clinic=c-med&clinician=s-bella",
    );
  });

  it("says how many can sign in and what share of the messages arrived (FR-ADM-01)", async () => {
    respond();
    show();
    expect(await screen.findByText("50 people can sign in to the console")).toBeInTheDocument();
    expect(await screen.findByText("93% of 30 messages delivered in 7 days")).toBeInTheDocument();
  });

  it("names the unit patients cannot book at, and what is missing", async () => {
    respond({ clinics: [EYE, MEDICAL, unit("c-new", "New Unit")] });
    show();
    expect(await screen.findByText("New Unit is not ready for booking")).toBeInTheDocument();
    expect(screen.getByText("Still needed: doctors.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Finish setting up" })).toHaveAttribute("href", "/console/onboarding?unit=c-new");
  });

  it("draws how visits ended, each day's messages and every unit, and says each in words", async () => {
    respond();
    show();
    const visits = await screen.findByRole("region", { name: "How visits ended" });
    expect(
      await within(visits).findByRole("img", { name: "Came: 60, Cancelled: 5, Did not come: 10, Still open: 25" }),
    ).toBeInTheDocument();
    const messages = screen.getByRole("region", { name: "Messages, last 7 days" });
    expect(await within(messages).findByRole("button", { name: /28 delivered, 2 failed/ })).toBeInTheDocument();
    const units = screen.getByRole("region", { name: "Visits by unit" });
    const bars = await within(units).findAllByRole("link");
    expect(bars.map((bar) => bar.getAttribute("aria-label"))).toEqual([
      "Medical Unit: Came 60, Cancelled 5, Did not come 10, Still open 5",
      "Eye Unit: Still open 20",
    ]);
    expect(bars[0]).toHaveAttribute("href", "/console?clinic=c-med");
    await userEvent.hover(bars[1] as HTMLElement);
    expect(within(units).getByText("Eye Unit: Still open 20")).toBeInTheDocument();
  });

  it("keeps the other charts when one cannot be read, and tries that one again", async () => {
    respond({ down: ["/messages"] });
    show();
    expect(await screen.findByText("The messages could not be read")).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: /^Came: 60/ })).toBeInTheDocument();
    respond();
    const card = screen.getByRole("region", { name: "Messages, last 7 days" });
    await userEvent.click(within(card).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /28 delivered, 2 failed/ })).toBeInTheDocument();
  });

  it("says what each chart will show in a week with no visits and no messages", async () => {
    respond({ report: { booked: 0, attended: 0, noShow: 0, cancelled: 0, lateCancelled: 0, units: [] } });
    show();
    expect(await screen.findByText("No visits this week")).toBeInTheDocument();
    expect(screen.getByText("No unit has visits this week")).toBeInTheDocument();
  });

  it("shows only administrators' changes", async () => {
    respond();
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Changes" }));
    const list = await screen.findByRole("list", { name: "Changes" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(list).toHaveTextContent("Changed a fee");
  });

  it("starts a new hospital with its first unit", async () => {
    respond({
      clinics: [],
      capacity: QUIET,
      failed: 1,
      awaiting: 0,
      entries: [],
      report: { booked: 0, attended: 0, noShow: 0, cancelled: 0, lateCancelled: 0, units: [] },
    });
    show();
    expect(await screen.findByRole("heading", { name: "Start with your first unit" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add a unit" })).toHaveAttribute("href", "/console/settings");
    expect(screen.getByText("Charts begin with your first visits")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Units" }));
    expect(screen.getByText("No units yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Changes" }));
    expect(await screen.findByText("No changes yet")).toBeInTheDocument();
  });

  it("does not call the hospital calm when a check could not be made, and tries again", async () => {
    respond({ capacity: QUIET, failed: 1, awaiting: 0, down: ["/capacity", "/messages"] });
    show();
    expect(await screen.findByText("Some checks could not be made")).toBeInTheDocument();
    expect(screen.queryByText("Nothing needs you now")).not.toBeInTheDocument();
    respond({ capacity: QUIET, failed: 1, awaiting: 0 });
    const needs = screen.getByRole("region", { name: "Needs you" });
    await userEvent.click(within(needs).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("1 coming visit with a failed message")).toBeInTheDocument();
  });

  it("shows one thing at a time on a tablet, the needs first", async () => {
    vi.stubGlobal("innerWidth", 820);
    respond();
    show();
    expect(await screen.findByText("Dr Ernest Tabi is away next week")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Units" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Units/ }));
    expect(await screen.findByRole("list", { name: "Units" })).toBeInTheDocument();
    expect(screen.queryByText("Dr Ernest Tabi is away next week")).not.toBeInTheDocument();
  });

  it("sends anyone else to their own schedule", async () => {
    respond();
    show("/console/overview", { ...ADMIN, roles: ["CLINIC_MANAGER"], clinicId: "c-med" } as Me);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/console$/);
    expect(screen.queryByRole("list", { name: "Units" })).not.toBeInTheDocument();
  });
});
