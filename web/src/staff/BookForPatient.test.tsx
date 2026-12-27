/** Booking for a patient at the desk (FR-BKG-07, FR-STF-14): what it asks, what it sends, and what it says when it cannot go on. */

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { ApiError, type Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { clock } from "../patient/data";
import { missingOf } from "./BookParts";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  apiAll: (path: string) => api(path),
}));
const tier = vi.hoisted(() => ({ now: "desktop" }));
vi.mock("../layout/fit", async (original) => ({
  ...(await original<typeof import("../layout/fit")>()),
  useTier: () => tier.now,
}));

const DESK = {
  personId: "p-desk",
  givenName: "Nadine",
  familyName: "Fotso",
  tenantId: "t-1",
  roles: ["RECEPTIONIST"],
  patientProfileId: null,
  staffId: "s-desk",
  clinicId: "u-med",
} as unknown as Me;
const AMINA = {
  patientProfileId: "pp-1",
  givenName: "Amina",
  familyName: "Ngo",
  phoneE164: "+237691000001",
  patientNumber: "RHB-000001",
  dateOfBirth: "1990-05-02",
};
const person = (id: string, givenName: string, familyName: string, clinicId = "u-med") => ({
  clinicianProfileId: id,
  clinicId,
  givenName,
  familyName,
  specialty: "Internal medicine",
  qualifications: [],
  registrationYear: 2010,
  seniorityBand: "EXPERIENCED",
  languages: ["en"],
});
const kind = (id: string, code: string, name: string, serviceLine: string) => ({
  appointmentTypeId: id,
  code,
  name,
  serviceLine,
  durationUnits: 3,
  bufferUnits: 1,
  bookableBy: "BOTH",
  minNoticeMinutes: 30,
  maxAdvanceDays: 60,
  cancellationWindowMinutes: 1440,
  clinicIds: ["u-med"],
});

let sent: { path: string; init?: { method?: string; json?: Record<string, unknown> } }[] = [];
let clinicians = [person("s-tabi", "Ernest", "Tabi")];
let types = [kind("at-first", "SPEC_FIRST", "First specialist consultation", "SPECIALIST")];
let slots: "some" | "none" | "broken" | "later" = "some";
let refuse: Error | null = null;
let sessions: ReturnType<typeof session>[] = [];

const GENERAL = kind("at-gen", "GEN_CONSULT", "General consultation", "GENERAL");
/** A session of the unit's queue, so many days from today. */
function session(ahead: number, fields: object = {}) {
  const date = clock.isoDate(new Date(Date.now() + ahead * 24 * 60 * 60 * 1000));
  return {
    sessionId: `se-${ahead}`,
    clinicId: "u-med",
    sessionDate: date,
    startTime: "00:00",
    endTime: "24:00",
    capacity: 40,
    issuedTickets: 6,
    remaining: 34,
    partOfDay: "MORNING",
    status: "OPEN",
    ...fields,
  };
}

beforeEach(() => {
  sent = [];
  tier.now = "desktop";
  clinicians = [person("s-tabi", "Ernest", "Tabi")];
  types = [kind("at-first", "SPEC_FIRST", "First specialist consultation", "SPECIALIST")];
  slots = "some";
  refuse = null;
  sessions = [session(0), session(1)];
  api.mockImplementation(async (path: string, init?: { method?: string; json?: Record<string, unknown> }) => {
    sent.push({ path, init });
    if (path === "/clinicians") return { clinicians };
    if (path === "/clinics") return { clinics: [{ clinicId: "u-med", name: "Medical Unit" }] };
    if (path === "/appointment-types") return { appointmentTypes: types };
    if (path.startsWith("/patients?q=")) return { results: path.includes("ngo") ? [AMINA] : [] };
    if (path === "/patients/pp-1") return AMINA;
    if (path === "/patients/pp-gone") throw new ApiError(404, "no such patient");
    if (path.includes("/slots")) {
      const from = new URL(path, "http://x").searchParams.get("from") ?? "";
      const first = from === clock.isoDate(new Date());
      if (slots === "broken") throw new Error("offline");
      if (slots === "none" || (slots === "later" && first)) return { days: {} };
      return { days: { [from]: [{ startAt: `${from}T09:00:00Z`, endAt: `${from}T09:30:00Z` }] } };
    }
    if (path === "/clinics/u-med/sessions") return { sessions };
    if (path.endsWith("/tickets") && init?.method === "POST") {
      if (refuse) throw refuse;
      return { appointmentId: "a-t", reference: "APT-T", position: 7 };
    }
    if (path === "/appointments" && init?.method === "POST") {
      if (refuse) throw refuse;
      return { appointmentId: "a-9", reference: "APT-9" };
    }
    throw new Error(`unexpected ${path}`);
  });
});

function Where() {
  const at = useLocation();
  return <output data-testid="where">{`${at.pathname}${at.search} ${(at.state as { said?: string } | null)?.said ?? ""}`}</output>;
}
function open(at = "/console/book", me: Me = DESK) {
  const session = { state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
  render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[at]}>
          <Where />
          <Routes>
            {staffRoutes}
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
}
const posted = () => sent.find((s) => s.path === "/appointments");
const bookIt = () => screen.getByRole("button", { name: /Book visit/ });

describe("what a booking still needs", () => {
  const all = {
    patient: true,
    channel: "PHONE" as const,
    callback: "+237691000001",
    facility: "",
    clinician: true,
    type: true,
    slot: true,
  };
  it("fr_stf_14: is nothing once every part is answered", () => expect(missingOf(all)).toEqual([]));
  it("fr_stf_14: is asked in order, and the visit type only once there is a doctor", () => {
    expect(missingOf({ ...all, patient: false, callback: "", clinician: false, type: false, slot: false })).toEqual([
      "patient",
      "callback",
      "doctor",
      "time",
    ]);
    expect(missingOf({ ...all, type: false })).toEqual(["type"]);
  });
  it("fr_stf_14: asks for a number only by phone, and a facility only for a referral", () => {
    expect(missingOf({ ...all, channel: "WALK_IN", callback: "" })).toEqual([]);
    expect(missingOf({ ...all, channel: "REFERRAL", callback: "" })).toEqual(["facility"]);
  });
});

describe("on a wide screen", () => {
  it("fr_bkg_07: finds the patient, and the callback number comes from the register", async () => {
    const user = userEvent.setup();
    open();
    await user.type(await screen.findByRole("combobox", { name: "Name, mobile or patient number" }), "ngo");
    await user.click(await screen.findByRole("button", { name: /Amina Ngo/ }));
    expect(screen.getByLabelText("Number to call back on")).toHaveValue("6 91 00 00 01");
    await user.click(screen.getByRole("button", { name: "Choose another patient" }));
    expect(screen.getByText("Find the patient first")).toBeInTheDocument();
  });

  it("fr_stf_14: sends nothing while a part is missing, and says which", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText("Find the patient first");
    await user.click(bookIt());
    expect(posted()).toBeUndefined();
    expect(screen.getByText("Search for them in the register.")).toBeInTheDocument();
    expect(screen.getByText("Enter a number to call back on, such as 6 70 00 00 00.")).toBeInTheDocument();
  });

  it("fr_bkg_07: opens the visit once booked, and says so there", async () => {
    const user = userEvent.setup();
    open("/console/book?patient=pp-1&clinician=s-tabi");
    await user.click(await screen.findByRole("radio", { name: "10:00" }));
    await user.click(bookIt());
    expect(await screen.findByText("Booked")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/console/visits/a-9 Booked APT-9 for Amina Ngo."), {
      timeout: 2000,
    });
  });

  it("fr_bkg_07: a time taken meanwhile is said, given up, and the times are read again", async () => {
    refuse = new ApiError(409, "that time has just been taken");
    const user = userEvent.setup();
    open("/console/book?patient=pp-1&clinician=s-tabi");
    await user.click(await screen.findByRole("radio", { name: "10:00" }));
    const before = sent.filter((s) => s.path.includes("/slots")).length;
    await user.click(bookIt());
    expect(await screen.findByText("That time has just been taken. Nothing was booked.")).toBeInTheDocument();
    expect(await screen.findByRole("radio", { name: "10:00" })).not.toBeChecked();
    expect(sent.filter((s) => s.path.includes("/slots")).length).toBe(before + 1);
  });

  it("fr_bkg_07: a lost answer is not called a failure, and the same booking can be sent again", async () => {
    refuse = new ApiError(0, "no answer", undefined, true);
    const user = userEvent.setup();
    open("/console/book?patient=pp-1&clinician=s-tabi");
    await user.click(await screen.findByRole("radio", { name: "10:00" }));
    await user.click(bookIt());
    expect(await screen.findByText(/may or may not be booked/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "10:00" })).toBeChecked();
    await user.click(bookIt());
    const keys = sent
      .filter((s) => s.path === "/appointments")
      .map((s) => (s.init as { headers?: Record<string, string> }).headers?.["Idempotency-Key"]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("fr_stf_14: a walk-in is offered today only", async () => {
    const user = userEvent.setup();
    open("/console/book?patient=pp-1&clinician=s-tabi");
    await screen.findByRole("radio", { name: "10:00" });
    await user.click(screen.getByRole("radio", { name: "Walk-in" }));
    await screen.findByRole("radio", { name: "10:00" });
    const asked = new URL(sent.filter((s) => s.path.includes("/slots")).at(-1)?.path as string, "http://x").searchParams;
    expect(asked.get("from")).toBe(asked.get("to"));
    await user.click(screen.getByRole("radio", { name: "10:00" }));
    await user.click(bookIt());
    expect(posted()?.init?.json).toMatchObject({ channel: "WALK_IN" });
    expect(posted()?.init?.json).not.toHaveProperty("callbackPhone");
  });

  it("fr_stf_14: a referral is offered specialist visits and procedures only", async () => {
    types = [...types, GENERAL];
    const user = userEvent.setup();
    open("/console/book?patient=pp-1");
    expect(await screen.findByRole("radio", { name: "General consultation" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Referral" }));
    // No queue for a referral: it goes straight to the doctors.
    expect(screen.queryByRole("radio", { name: "General consultation" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Doctor: / }));
    await user.click(screen.getByRole("option", { name: /Ernest Tabi/ }));
    expect(await screen.findByRole("radio", { name: "First specialist consultation" })).toBeChecked();
    expect(screen.queryByRole("radio", { name: "General consultation" })).not.toBeInTheDocument();
  });

  it("fr_bkg_07: a week with no free time says so and turns to the next", async () => {
    slots = "later";
    const user = userEvent.setup();
    open("/console/book?patient=pp-1&clinician=s-tabi");
    await user.click(await screen.findByRole("button", { name: "See the next week" }));
    expect(await screen.findByRole("radio", { name: "10:00" })).toBeInTheDocument();
  });

  it("fr_bkg_07: times that cannot be read can be asked for again", async () => {
    slots = "broken";
    const user = userEvent.setup();
    open("/console/book?patient=pp-1&clinician=s-tabi");
    expect(await screen.findByText("Free times could not be loaded")).toBeInTheDocument();
    slots = "some";
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("radio", { name: "10:00" })).toBeInTheDocument();
  });

  it("fr_bkg_07: a patient who is not on the register is said, not dropped", async () => {
    open("/console/book?patient=pp-gone");
    expect(await screen.findByText("That patient is not on the register. Search for them here.")).toBeInTheDocument();
  });

  it("fr_stf_14: books only in the desk's own unit", async () => {
    clinicians = [person("s-other", "Paul", "Etoa", "u-other")];
    open();
    expect(await screen.findByText("No doctors to book with yet")).toBeInTheDocument();
  });

  it("fr_stf_14: names the unit over its doctors, and offers nobody from another", async () => {
    clinicians = [person("s-tabi", "Ernest", "Tabi"), person("s-other", "Paul", "Etoa", "u-other")];
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: /^Doctor: / }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringContaining("Ernest Tabi")]);
    expect(screen.getByText("Your unit: Medical Unit")).toBeInTheDocument();
  });

  it("fr_stf_14: a specialist books only themselves, starting on the follow-up", async () => {
    clinicians = [person("s-tabi", "Ernest", "Tabi"), person("s-two", "Aicha", "Bello")];
    types = [...types, kind("at-follow", "SPEC_FOLLOW", "Specialist follow-up", "SPECIALIST")];
    open("/console/book?patient=pp-1&clinician=s-two", { ...DESK, roles: ["CLINICIAN"], staffId: "s-tabi" } as Me);
    expect(await screen.findByText("Dr Ernest Tabi (you)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose another doctor" })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Specialist follow-up" })).toBeChecked();
  });

  it("fr_stf_14: an administrator is sent back to the register", async () => {
    open("/console/book", { ...DESK, roles: ["TENANT_ADMIN"] } as Me);
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/console/patients"));
  });
});

describe("in a unit that runs the queue", () => {
  const given = () => sent.find((s) => s.path.endsWith("/tickets"));
  const give = () => screen.getByRole("button", { name: /Give a place/ });
  beforeEach(() => {
    types = [GENERAL];
  });

  it("fr_bkg_11: gives a place in a session, and never asks for a doctor", async () => {
    const user = userEvent.setup();
    open("/console/book?patient=pp-1");
    // Nothing is chosen for the desk to read as a doctor's day.
    expect(await screen.findByRole("radio", { name: /Morning/ })).toBeChecked();
    expect(screen.queryByText("Doctor and visit")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Doctor/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Referral" })).not.toBeInTheDocument();
    expect(screen.getByText(/there is no doctor to choose/)).toBeInTheDocument();
    await user.click(give());
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/console/visits/a-t Amina Ngo has place 7."), {
      timeout: 2000,
    });
    expect(given()?.path).toBe("/sessions/se-0/tickets");
    expect(given()?.init?.json).toEqual({ patientProfileId: "pp-1", channel: "PHONE", callbackPhone: "+237691000001" });
    expect(posted()).toBeUndefined();
  });

  it("fr_bkg_11: a doctor named in the address is not booked either", async () => {
    open("/console/book?patient=pp-1&clinician=s-tabi");
    expect(await screen.findByRole("radio", { name: /Morning/ })).toBeInTheDocument();
    expect(screen.queryByText(/Ernest Tabi/)).not.toBeInTheDocument();
  });

  it("fr_bkg_13: a walk-in joins today's queue only", async () => {
    const user = userEvent.setup();
    open("/console/book?patient=pp-1");
    const days = await screen.findByRole("radiogroup", { name: "Day" });
    expect(within(days).getAllByRole("radio")).toHaveLength(2);
    await user.click(screen.getByRole("radio", { name: "Walk-in" }));
    // There is only today to choose, so the day is not asked.
    expect(screen.queryByRole("radiogroup", { name: "Day" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("radio", { name: /Morning/ })).toHaveLength(1);
    await user.click(give());
    expect(given()?.init?.json).toEqual({ patientProfileId: "pp-1", channel: "WALK_IN" });
  });

  it("fr_stf_14: a walk-in starts on the session open now, and a call has to choose", async () => {
    sessions = [session(0), session(0, { sessionId: "se-later", startTime: "23:58", partOfDay: "AFTERNOON" })];
    const user = userEvent.setup();
    open("/console/book?patient=pp-1");
    expect(await screen.findByRole("radio", { name: /Morning/ })).not.toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Walk-in" }));
    expect(screen.getByRole("radio", { name: /Morning/ })).toBeChecked();
  });

  it("fr_bkg_10: with nothing open, says who opens a session", async () => {
    sessions = [session(0, { status: "CLOSED" })];
    open("/console/book?patient=pp-1");
    expect(await screen.findByText("No sessions are open yet")).toBeInTheDocument();
    expect(screen.getByText(/Your unit manager opens the sessions/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the queue" })).toHaveAttribute("href", "/console/queue");
  });

  it("fr_bkg_10: a manager is told to open one, and a full unit says it is full", async () => {
    sessions = [session(0, { remaining: 0 })];
    open("/console/book?patient=pp-1", { ...DESK, roles: ["CLINIC_MANAGER"] } as Me);
    expect(await screen.findByText("Every session is full")).toBeInTheDocument();
    expect(screen.getByText(/Open a session in the queue/)).toBeInTheDocument();
  });

  it("fr_bkg_11: a place refused is said, and the sessions are read again", async () => {
    refuse = new ApiError(409, "that session is full");
    const user = userEvent.setup();
    open("/console/book?patient=pp-1");
    await screen.findByRole("radio", { name: /Morning/ });
    await user.click(give());
    expect(await screen.findByText("That session is full. No place was given.")).toBeInTheDocument();
    await waitFor(() => expect(sent.filter((s) => s.path.endsWith("/sessions"))).toHaveLength(2));
  });

  it("fr_bkg_09: a unit with both asks which, and only a visit with a doctor names one", async () => {
    types = [GENERAL, kind("at-first", "SPEC_FIRST", "First specialist consultation", "SPECIALIST")];
    const user = userEvent.setup();
    open("/console/book?patient=pp-1");
    expect(await screen.findByRole("radio", { name: "General consultation" })).toBeChecked();
    expect(screen.queryByText(/Ernest Tabi/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Visit with a doctor" }));
    await user.click(screen.getByRole("button", { name: /^Doctor: / }));
    await user.click(screen.getByRole("option", { name: /Ernest Tabi/ }));
    await user.click(await screen.findByRole("radio", { name: "10:00" }));
    await user.click(bookIt());
    expect(posted()?.init?.json).toMatchObject({ clinicianProfileId: "s-tabi", appointmentTypeId: "at-first" });
  });

  it("fr_bkg_11: a phone asks three things, none of them a doctor", async () => {
    tier.now = "mobile";
    window.scrollTo = vi.fn() as never;
    const user = userEvent.setup();
    open("/console/book?patient=pp-1");
    expect(await screen.findByText("Step 2 of 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Step 3 of 3")).toBeInTheDocument();
    await user.click(give());
    expect(given()?.path).toBe("/sessions/se-0/tickets");
  });
});

describe("on a phone", () => {
  beforeEach(() => {
    tier.now = "mobile";
    window.scrollTo = vi.fn() as never;
  });

  it("fr_bkg_07: asks one thing at a time, and back turns back a step", async () => {
    clinicians = [person("s-tabi", "Ernest", "Tabi"), person("s-two", "Aicha", "Bello")];
    const user = userEvent.setup();
    open();
    await user.type(await screen.findByRole("combobox", { name: "Name, mobile or patient number" }), "ngo");
    await user.click(await screen.findByRole("button", { name: /Amina Ngo/ }));
    expect(screen.getByText("Step 2 of 4")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    // Nothing chosen yet: it stays on the doctors.
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Step 3 of 4")).toBeInTheDocument();
    expect(screen.getByText("Your unit: Medical Unit")).toBeInTheDocument();
    await user.click(within(screen.getByRole("list", { name: "Doctors" })).getByRole("button", { name: /Tabi/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(await screen.findByRole("radio", { name: "10:00" }));
    await act(async () => user.click(screen.getByRole("button", { name: "Back" })));
    expect(screen.getByText("Step 3 of 4")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(await screen.findByRole("radio", { name: "10:00" }));
    await user.click(bookIt());
    expect(posted()?.init?.json).toMatchObject({ patientProfileId: "pp-1", clinicianProfileId: "s-tabi", channel: "PHONE" });
  });

  it("fr_bkg_07: a step opened with answers missing gives way to the first that needs them", async () => {
    open("/console/book?step=when");
    expect(await screen.findByText("Step 1 of 4")).toBeInTheDocument();
  });

  it("fr_bkg_07: starts at how they reached the desk when the patient is known", async () => {
    open("/console/book?patient=pp-1");
    expect(await screen.findByText("Step 2 of 4")).toBeInTheDocument();
  });
});
