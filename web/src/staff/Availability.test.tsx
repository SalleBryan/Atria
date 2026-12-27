import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { ApiError, type Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import type { Availability } from "./availabilityView";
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

function person(roles: string[], staffId: string): Me {
  return {
    personId: "p-1",
    givenName: "Ada",
    familyName: "Nkeng",
    tenantId: "t-1",
    roles,
    patientProfileId: null,
    staffId,
    clinicId: "c-med",
  } as unknown as Me;
}

const CLINICIANS = [
  { clinicianProfileId: "s-tabi", clinicId: "c-med", givenName: "Ernest", familyName: "Tabi", specialty: "Internal medicine" },
  { clinicianProfileId: "s-bello", clinicId: "c-med", givenName: "Aicha", familyName: "Bello", specialty: "Dermatology" },
];

const OWN: Availability = {
  clinicianProfileId: "s-tabi",
  usesUnitHours: false,
  hours: { "0": { start: "08:00", end: "16:00" }, "1": { start: "08:00", end: "12:00" } },
  unitHours: { "0": { start: "07:30", end: "15:30" } },
  timeOff: [],
  managers: ["Nadine Fotso"],
  hoursChangedAt: null,
  visitsOutside: [],
};
const LEAVE = {
  groupId: "x-1",
  kind: "LEAVE" as const,
  from: "2099-01-05",
  to: "2099-01-09",
  startTime: null,
  endTime: null,
  reason: "Annual leave",
};

type Sent = { method?: string; json?: Record<string, unknown> };
let found: Availability;
let inside: number;
let clinicians: typeof CLINICIANS;
let answer: (path: string, sent: Sent) => unknown;
const sent = (method: string) =>
  api.mock.calls.filter(([, init]) => init?.method === method).map(([path, init]) => ({ path, json: init.json }));

beforeEach(() => {
  vi.clearAllMocks();
  tier.now = "desktop";
  found = OWN;
  inside = 0;
  clinicians = CLINICIANS;
  answer = () => ({ disrupted: [] });
  api.mockImplementation(async (path: string, init?: Sent) => {
    if (init?.method) return answer(path, init);
    if (path === "/clinicians") return { clinicians };
    if (path === "/clinics") return { clinics: [{ clinicId: "c-med", name: "Medical Outpatient Unit" }] };
    if (path === "/appointment-types") return { appointmentTypes: [] };
    if (path.includes("/availability?")) return { ...found, visitsInside: inside };
    if (path.endsWith("/availability")) return found;
    throw new Error(`unexpected ${path}`);
  });
});

const TABI = person(["CLINICIAN"], "s-tabi");
/** Whose hours a manager opens; without it, the first doctor by name. */
const OF_TABI = "/console/availability?clinician=s-tabi";
const MANAGER = person(["CLINIC_MANAGER"], "s-manager");
const DESK = person(["RECEPTIONIST"], "s-desk");

function open(me: Me, at = "/console/availability") {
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

describe("the working week", () => {
  it("fr_dir_03: the unit manager changes a day and saves the week, days off left off", async () => {
    const user = open(MANAGER, OF_TABI);
    await user.click(await screen.findByRole("switch", { name: "Works on Tuesday" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const [put] = sent("PUT");
    expect(put?.path).toBe("/clinicians/s-tabi/hours");
    expect(put?.json?.days).toMatchObject({ "0": { start: "08:00", end: "16:00" }, "1": null, "2": null });
    expect(await screen.findByText(/Hours saved/)).toBeInTheDocument();
  });

  it("fr_dir_03: nothing waits to be saved until something changes, and a change can be undone", async () => {
    const user = open(MANAGER, OF_TABI);
    const tuesday = await screen.findByRole("switch", { name: "Works on Tuesday" });
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    await user.click(tuesday);
    expect(screen.getByText("1 day changed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(tuesday).toBeChecked();
    expect(screen.queryByText("1 day changed")).not.toBeInTheDocument();
  });

  it("fr_dir_03: a week with no working day is not sent, because it would open the unit's hours", async () => {
    const user = open(MANAGER, OF_TABI);
    await user.click(await screen.findByRole("switch", { name: "Works on Monday" }));
    await user.click(screen.getByRole("switch", { name: "Works on Tuesday" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Keep at least one working day");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(sent("PUT")).toEqual([]);
  });

  it("fr_dir_03: an answer that never came is not called a failure, and the week is kept to send again", async () => {
    answer = () => {
      throw new ApiError(0, "Atria could not be reached.", undefined, true);
    };
    const user = open(MANAGER, OF_TABI);
    await user.click(await screen.findByRole("switch", { name: "Works on Tuesday" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("may have been saved");
    expect(screen.getByRole("switch", { name: "Works on Tuesday" })).not.toBeChecked();
  });

  it("fr_dir_03: a manager's change to one doctor is kept while another is looked at", async () => {
    const user = open(MANAGER);
    await user.click(await screen.findByRole("switch", { name: "Works on Tuesday" }));
    const pick = async (from: string, to: RegExp) => {
      await user.click(screen.getByRole("button", { name: `Doctor: ${from}` }));
      await user.click(await screen.findByRole("option", { name: to }));
    };
    await pick("Dr Aicha Bello", /Ernest Tabi/);
    expect(await screen.findByRole("switch", { name: "Works on Tuesday" })).toBeChecked();
    await pick("Dr Ernest Tabi", /Aicha Bello/);
    expect(await screen.findByRole("switch", { name: "Works on Tuesday" })).not.toBeChecked();
  });

  it("fr_dir_03: goes back to the unit's hours once that is confirmed", async () => {
    const user = open(MANAGER, OF_TABI);
    await user.click(await screen.findByRole("button", { name: "Use the unit's hours" }));
    expect(sent("PUT")).toEqual([]);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Use them" }));
    expect(sent("PUT")[0]?.json).toEqual({ days: {} });
  });

  it("fr_dir_03: on a phone a day's hours open in a sheet, and can go to every working day", async () => {
    tier.now = "mobile";
    const user = open(MANAGER, OF_TABI);
    await user.click(await screen.findByRole("button", { name: /^Monday, 08:00 to 16:00/ }));
    const sheet = screen.getByRole("dialog", { name: "Monday" });
    await user.click(within(sheet).getByRole("checkbox"));
    await user.click(within(sheet).getByRole("button", { name: "Use these hours" }));
    expect(screen.getByRole("button", { name: /^Tuesday, 08:00 to 16:00/ })).toBeInTheDocument();
    expect(screen.getByText("1 day changed")).toBeInTheDocument();
  });

  it("the desk reads the hours and cannot change them", async () => {
    open(DESK);
    expect(await screen.findByText("08:00 to 16:00")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use the unit's hours" })).not.toBeInTheDocument();
  });
});

describe("time off", () => {
  it("fr_stf_10: the desk marks a clinician unavailable and hears how many patients were asked", async () => {
    answer = () => ({ disrupted: [{}, {}] });
    const user = open(DESK);
    await user.click(await screen.findByRole("button", { name: "Report absence today" }));
    const sheet = screen.getByRole("dialog", { name: "Report absence today" });
    // The desk may only mark unavailable, so there is no choice of kind.
    expect(within(sheet).queryByRole("radio")).not.toBeInTheDocument();
    await user.type(within(sheet).getByRole("textbox", { name: "Reason" }), "Called away");
    await user.click(within(sheet).getByRole("button", { name: "Report absence" }));
    expect(sent("POST")[0]).toEqual({
      path: "/clinicians/s-bello/time-off",
      json: { kind: "UNAVAILABLE", reason: "Called away", date: today(), startTime: "08:00", endTime: "12:00" },
    });
    expect(await screen.findByText(/2 patients are asked to choose a new time/)).toBeInTheDocument();
  });

  it("fr_dir_05: leave is whole days, and needs a reason", async () => {
    const user = open(MANAGER, OF_TABI);
    await user.click(await screen.findByRole("button", { name: "Take time off" }));
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("radio", { name: /Take leave/ }));
    await user.click(within(sheet).getByRole("button", { name: "Take the time" }));
    expect(within(sheet).getByRole("alert")).toHaveTextContent("Say why.");
    expect(sent("POST")).toEqual([]);
    await user.type(within(sheet).getByRole("textbox", { name: "Reason" }), "Annual leave");
    await user.click(within(sheet).getByRole("button", { name: "Take the time" }));
    expect(sent("POST")[0]?.json).toEqual({ kind: "LEAVE", reason: "Annual leave", from: today(), to: today() });
  });

  it("fr_dir_04: time that holds visits is refused, with the way to that day", async () => {
    answer = () => {
      throw new ApiError(409, "that time holds visits");
    };
    const user = open(MANAGER, OF_TABI);
    await user.click(await screen.findByRole("button", { name: "Take time off" }));
    const sheet = screen.getByRole("dialog");
    await user.type(within(sheet).getByRole("textbox", { name: "Reason" }), "Meeting");
    await user.click(within(sheet).getByRole("button", { name: "Take the time" }));
    expect(await within(sheet).findByRole("link", { name: "See that day" })).toHaveAttribute(
      "href",
      `/console?date=${today()}&clinician=s-tabi`,
    );
  });

  it("fr_dir_04: an answer that never came asks to look before trying again", async () => {
    answer = () => {
      throw new ApiError(0, "Atria could not be reached.", undefined, true);
    };
    const user = open(MANAGER, OF_TABI);
    await user.click(await screen.findByRole("button", { name: "Take time off" }));
    await user.type(within(screen.getByRole("dialog")).getByRole("textbox", { name: "Reason" }), "Meeting");
    await user.click(screen.getByRole("button", { name: "Take the time" }));
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("look under Time off before trying again");
  });

  it("fr_dir_05: gives leave back once that is confirmed, and so with time marked unavailable", async () => {
    found = { ...OWN, timeOff: [LEAVE, { ...LEAVE, groupId: "x-2", kind: "UNAVAILABLE", reason: "Emergency" }] };
    const user = open(MANAGER, OF_TABI);
    const back = await screen.findAllByRole("button", { name: /^Give back: / });
    expect(back).toHaveLength(2);
    await user.click(back[0] as HTMLElement);
    expect(sent("DELETE")).toEqual([]);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Give back" }));
    expect(sent("DELETE")[0]?.path).toBe("/clinicians/s-tabi/time-off/x-1");
    expect(await screen.findByText(/Time given back/)).toBeInTheDocument();
  });

  it("fr_stf_08: the desk takes back what it marked, and only that", async () => {
    const away = { ...LEAVE, kind: "UNAVAILABLE" as const, reason: "Wrong name picked" };
    found = { ...OWN, timeOff: [LEAVE, { ...away, groupId: "x-3" }, { ...away, groupId: "x-2", from: today(), to: today() }] };
    const user = open(DESK);
    await user.click(await screen.findByRole("button", { name: /^Give back: / }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Give back" }));
    expect(sent("DELETE")[0]?.path).toBe("/clinicians/s-bello/time-off/x-2");
  });

  it("fr_stf_08: says how many visits the time holds before it is taken", async () => {
    inside = 2;
    const user = open(DESK);
    await user.click(await screen.findByRole("button", { name: "Report absence today" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText(/2 visits are booked in this time\. Those patients will be asked/)).toBeInTheDocument();
    expect(sent("POST")).toEqual([]);
  });

  it("names the visits it could not change", async () => {
    answer = () => ({ disrupted: [{}], unchanged: [{}] });
    const user = open(DESK);
    await user.click(await screen.findByRole("button", { name: "Report absence today" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Emergency");
    await user.click(within(dialog).getByRole("button", { name: "Report absence" }));
    expect(await screen.findByText(/1 patient is asked to choose a new time\. 1 patient is already here/)).toBeInTheDocument();
  });
});

describe("who decides (ADR 0032)", () => {
  it("a doctor reads their own week and who sets it, and changes none of it", async () => {
    found = { ...OWN, hoursChangedAt: "2026-12-20T09:00:00Z", timeOff: [LEAVE] };
    open(TABI);
    expect(await screen.findByText("Unit manager: Nadine Fotso")).toBeInTheDocument();
    expect(screen.getByText(/Ask them to change your hours or give you leave\. Hours last changed on/)).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    for (const name of ["Take time off", /^Give back/, "Use the unit's hours"])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("the page is named after the doctor whose week it is, and the name opens the others", async () => {
    const user = open(MANAGER);
    const title = await screen.findByRole("heading", { level: 1 });
    await user.click(await within(title).findByRole("button", { name: "Doctor: Dr Aicha Bello" }));
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    expect(screen.getByText("Your unit: Medical Outpatient Unit")).toBeInTheDocument();
  });

  it("a doctor's own page keeps its own name", async () => {
    open(TABI);
    expect(await screen.findByRole("heading", { level: 1, name: "Availability" })).toBeInTheDocument();
  });

  it("a doctor who falls ill reports today, and no other day is offered", async () => {
    const user = open(TABI);
    await user.click(await screen.findByRole("button", { name: "Report absence today" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText(/For any other day, ask the unit manager/)).toBeInTheDocument();
    expect(within(sheet).queryByText("Day")).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole("checkbox", { name: "The whole day" }));
    await user.type(within(sheet).getByRole("textbox", { name: "Reason" }), "Unwell");
    await user.click(within(sheet).getByRole("button", { name: "Report absence" }));
    expect(sent("POST")[0]).toEqual({
      path: "/clinicians/s-tabi/time-off",
      json: { kind: "UNAVAILABLE", reason: "Unwell", date: today() },
    });
  });

  it("a doctor with no hours yet is told who sets them", async () => {
    found = { ...OWN, usesUnitHours: true, hours: {}, unitHours: {} };
    open(TABI);
    expect(await screen.findByText(/The unit manager sets them/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Set the hours" })).not.toBeInTheDocument();
  });

  it("a unit with no manager says that nobody can change them, and what helps", async () => {
    found = { ...OWN, managers: [] };
    open(DESK);
    expect(await screen.findByText("This unit has no manager")).toBeInTheDocument();
    expect(screen.getByText(/until an administrator gives it one/)).toBeInTheDocument();
  });

  it("names the visits left outside the hours, each with the way to it", async () => {
    found = {
      ...OWN,
      visitsOutside: [{ appointmentId: "a-1", reference: "APT-1", startAt: "2099-01-05T15:00:00Z", endAt: "2099-01-05T15:30:00Z" }],
    };
    open(MANAGER, OF_TABI);
    expect(await screen.findByRole("heading", { name: "1 visit outside these hours" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /16:00.*APT-1/ })).toHaveAttribute("href", "/console/visits/a-1");
  });
});

describe("before there is anything to show", () => {
  it("fr_dir_03: no hours at all offers a week to start from", async () => {
    found = { ...OWN, usesUnitHours: true, hours: {}, unitHours: {} };
    const user = open(MANAGER, OF_TABI);
    expect(await screen.findByText("No working hours yet")).toBeInTheDocument();
    expect(screen.getByText("No time off ahead")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Set the hours" }));
    expect(screen.getByText("5 days changed")).toBeInTheDocument();
  });

  it("a unit with no doctors says who adds them", async () => {
    clinicians = [];
    open(MANAGER);
    expect(await screen.findByText("No doctors in this unit yet")).toBeInTheDocument();
  });

  it("is not an administrator's page", async () => {
    open({ ...person(["TENANT_ADMIN"], "s-admin"), clinicId: null } as Me);
    expect(screen.queryByRole("heading", { name: "Availability" })).not.toBeInTheDocument();
  });
});
