import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, useLocation } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { today } from "./data";
import type { RosterRow } from "./rosterView";
import { staffRoutes } from "./routes";
import { needsOf, openFirst } from "./unitView";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  // The screens read whole lists through apiAll, which calls api from inside its module; route it to the stub.
  apiAll: (path: string) => api(path),
}));

const HOUR = 3600 * 1000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString().replace(/\.\d{3}Z$/, "Z");

const MANAGER: Me = {
  personId: "p-desk",
  givenName: "Nadine",
  familyName: "Fotso",
  email: null,
  phoneE164: null,
  tenantId: "t-1",
  roles: ["CLINIC_MANAGER"],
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
const row = (id: string, familyName: string, over: Partial<RosterRow> = {}): RosterRow => ({
  clinicianProfileId: id,
  givenName: "Esther",
  familyName,
  specialty: "Paediatrics",
  status: "ON_SHIFT",
  startsAt: "07:30",
  endsAt: "15:30",
  timeOff: [],
  visits: 3,
  bookedMinutes: 90,
  workingMinutes: 480,
  load: 0.19,
  ...over,
});
const LEAVE = { status: "LEAVE" as const, timeOff: [{ kind: "LEAVE", startTime: null, endTime: null }], load: null };

const FULL = [
  visit("here", -0.2, "pp-ama", "ARRIVED"),
  visit("ahead", 0.1, "pp-ines", "BOOKED", "s-nkoulou"),
  visit("lost", 0.2, "pp-brice", "DISRUPTED"),
  visit("never", -2, "pp-joel"),
];

function respond({
  appointments = FULL as unknown[],
  doctors = [row("s-mbarga", "Mbarga"), row("s-nkoulou", "Nkoulou", LEAVE)],
  failed = 2,
  down = [] as string[],
} = {}) {
  api.mockImplementation(async (path: string) => {
    if (down.some((part) => path.includes(part))) throw new Error("down");
    if (path === "/clinicians") return { clinicians: doctors.map((d) => ({ ...d, clinicId: "c-akwa" })) };
    if (path === "/clinics")
      return { clinics: [{ clinicId: "c-akwa", name: "Medical Unit", address: null, phone: null, openingHours: null }] };
    if (path === "/appointment-types")
      return {
        appointmentTypes: [{ appointmentTypeId: "at-follow", name: "Follow-up", serviceLine: "SPECIALIST", clinicIds: ["c-akwa"] }],
      };
    if (path.startsWith("/clinics/c-akwa/day")) return { appointments, patients: PATIENTS };
    if (path.startsWith("/clinics/c-akwa/roster")) return { clinicId: "c-akwa", date: today(), clinicians: doctors, onShift: 1 };
    if (path.startsWith("/clinics/c-akwa/messages")) return { counts: { FAILED: failed }, messages: [] };
    if (path.startsWith("/clinics/c-akwa/report")) return { attended: 40, noShow: 5 };
    if (/^\/appointments\/[^/]+\/(arrive|no-show)$/.test(path)) return {};
    throw new Error(`unexpected ${path}`);
  });
}

function Where() {
  const { pathname, search } = useLocation();
  return <span data-testid="where">{pathname + search}</span>;
}

function renderConsole(me: Me, path = "/console") {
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

afterEach(() => api.mockReset());

describe("needsOf", () => {
  const visits = FULL as never[];

  it("puts patients who would find nobody first, then lost times, then the record, then messages", () => {
    expect(needsOf(visits, [row("s-mbarga", "Mbarga"), row("s-nkoulou", "Nkoulou", LEAVE)], 2)).toEqual([
      { id: "away", clinicianProfileId: "s-nkoulou", count: 1, allDay: true },
      { id: "moves", count: 1 },
      { id: "check", count: 1 },
      { id: "messages", count: 2 },
    ]);
  });

  it("counts for a part of the day only the visits inside it, up to its end", () => {
    const noon = Date.parse("2026-12-23T11:00:00Z"); // 12:00 at the hospital
    const timed = (id: string, minutes: number) =>
      ({
        ...visit(id, 0, "pp-ama"),
        startAt: new Date(noon + minutes * 60000).toISOString(),
        endAt: new Date(noon + (minutes + 30) * 60000).toISOString(),
      }) as never;
    const blocked = row("s-mbarga", "Mbarga", { timeOff: [{ kind: "BLOCK", startTime: "12:00", endTime: "13:00" }] });
    expect(needsOf([timed("before", -30), timed("in", 0), timed("end", 60)], [blocked], 0, noon - 3600_000)).toEqual([
      { id: "away", clinicianProfileId: "s-mbarga", count: 1, allDay: false },
    ]);
  });

  it("asks for nothing when a doctor is off with nobody booked", () => {
    expect(needsOf([], [row("s-mbarga", "Mbarga", { status: "OFF" })], 0)).toEqual([]);
  });

  it("lists what is still open before what is over", () => {
    const done = visit("done", -1.5, "pp-joel", "COMPLETED");
    expect(openFirst([done, ...FULL] as never[]).map((v) => v.appointmentId)).toEqual(["never", "here", "ahead", "lost", "done"]);
  });
});

describe("the unit manager's day", () => {
  const needs = () => screen.findByRole("region", { name: "Needs you" });

  it("opens on what needs the manager, with the unit in one sentence", async () => {
    respond();
    renderConsole(MANAGER);
    const panel = within(await needs());
    expect(await panel.findByRole("heading", { name: "Dr Esther Nkoulou is away" })).toBeInTheDocument();
    expect(panel.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Dr Esther Nkoulou is away",
      "1 patient needs a new time",
      "1 visit has no arrival recorded",
      "2 messages failed today",
    ]);
    expect(screen.getByRole("heading", { name: "2 patients still to see" })).toBeInTheDocument();
    expect(screen.getByText("1 of 2 doctors working now")).toBeInTheDocument();
    expect(await screen.findByText("40 of 45 patients came")).toBeInTheDocument();
  });

  it("leads from a doctor who is away to their visits, and back to everyone's", async () => {
    respond();
    renderConsole(MANAGER);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "See their visits" }));
    const cards = () => within(screen.getByRole("list", { name: "Visits" })).getAllByRole("listitem");
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toHaveTextContent("Ines Beyala");
    await user.click(screen.getByRole("button", { name: /Show every visit/ }));
    expect(cards()).toHaveLength(4);
  });

  it("chooses a doctor from the doctors themselves", async () => {
    respond();
    renderConsole(MANAGER);
    await userEvent.setup().click(await screen.findByRole("button", { name: /Dr Esther Mbarga/ }));
    expect(screen.getByTestId("where")).toHaveTextContent("clinician=s-mbarga");
    expect(screen.queryByText("Ines Beyala")).not.toBeInTheDocument();
  });

  it("records an answer about a visit nobody recorded", async () => {
    respond();
    renderConsole(MANAGER);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Check" }));
    await user.click(await screen.findByRole("button", { name: "They came" }));
    expect(api).toHaveBeenCalledWith("/appointments/never/arrive", { method: "POST" });
  });

  it("says when nothing needs them, and only once everything was read", async () => {
    respond({ appointments: [], doctors: [row("s-mbarga", "Mbarga")], failed: 0 });
    renderConsole(MANAGER);
    expect(await screen.findByText("Nothing needs you now")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Nobody is booked" })).toBeInTheDocument();
  });

  it("does not say all is well when a check could not be made", async () => {
    respond({ appointments: [], doctors: [row("s-mbarga", "Mbarga")], down: ["/messages"] });
    renderConsole(MANAGER);
    expect(await screen.findByText("Some checks could not be made")).toBeInTheDocument();
    expect(screen.queryByText("Nothing needs you now")).not.toBeInTheDocument();
  });

  it("explains a unit with no doctors yet", async () => {
    respond({ appointments: [], doctors: [], failed: 0 });
    renderConsole(MANAGER);
    expect(await screen.findByText("No doctors in this unit yet")).toBeInTheDocument();
  });
});
