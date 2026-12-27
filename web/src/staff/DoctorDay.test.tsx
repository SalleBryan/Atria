import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, useLocation } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { shiftDate, today } from "./data";
import { doctorDay } from "./doctorView";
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

const DOCTOR: Me = {
  personId: "p-desk",
  givenName: "Nadine",
  familyName: "Fotso",
  email: null,
  phoneE164: null,
  tenantId: "t-1",
  roles: ["CLINICIAN"],
  patientProfileId: null,
  staffId: "s-desk",
  clinicId: "c-akwa",
  phoneVerified: true,
  languages: [],
  permissions: {},
  landing: [],
};
function visit(id: string, hoursAhead: number, patient: string, state = "BOOKED", clinician = "s-desk") {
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
/** Half an hour each, around now. */
const FULL = [
  visit("with", -0.4, "pp-brice", "IN_CONSULTATION"),
  visit("ready", -0.2, "pp-ama", "ARRIVED"),
  visit("ahead", 0.1, "pp-ines"),
  visit("seen", -1.5, "pp-joel", "COMPLETED"),
  visit("never", -2, "pp-joel"),
];

/** What the unit manager changed for this doctor, until it is read. */
let news: object[] = [];
const NEWS = [
  {
    changeId: "hc-1",
    what: "HOURS",
    at: "2026-12-26T13:20:00Z",
    by: "Rose Obi",
    givenBack: false,
    days: [
      { weekday: 2, before: { start: "08:00", end: "15:30" }, after: { start: "08:00", end: "12:00" } },
      { weekday: 4, before: { start: "08:00", end: "15:30" }, after: null },
    ],
  },
  {
    changeId: "hc-2",
    what: "TIME_OFF",
    at: "2026-12-26T13:22:00Z",
    by: "Rose Obi",
    givenBack: false,
    kind: "LEAVE",
    from: "2027-01-04",
    to: "2027-01-08",
  },
  {
    changeId: "hc-3",
    what: "TIME_OFF",
    at: "2026-12-26T13:23:00Z",
    by: "Rose Obi",
    givenBack: true,
    kind: "BLOCK",
    from: "2027-01-12",
    to: "2027-01-12",
    startTime: "10:00",
    endTime: "11:00",
  },
];

/** The API, holding the visits' states as it goes, as the real one does. */
function respond(appointments: { appointmentId: string; state: string }[] = FULL, general = false) {
  const kept = appointments.map((a) => ({ ...a }));
  const after: Record<string, string> = { arrive: "ARRIVED", start: "IN_CONSULTATION", complete: "COMPLETED", "no-show": "NO_SHOW" };
  api.mockImplementation(async (path: string) => {
    if (path === "/clinicians")
      return {
        clinicians: [{ clinicianProfileId: "s-desk", clinicId: "c-akwa", givenName: "Esther", familyName: "Mbarga", specialty: null }],
      };
    if (path === "/clinics")
      return { clinics: [{ clinicId: "c-akwa", name: "Medical Outpatient Unit", address: null, phone: null, openingHours: null }] };
    if (path === "/appointment-types")
      return {
        appointmentTypes: [
          {
            appointmentTypeId: "at-follow",
            name: "Follow-up consultation",
            serviceLine: general ? "GENERAL" : "SPECIALIST",
            clinicIds: ["c-akwa"],
            durationMinutes: 30,
            intakeFormId: "f-1",
          },
        ],
      };
    if (path.startsWith("/clinicians/s-desk/calendar")) return { appointments: kept.map((a) => ({ ...a })), patients: PATIENTS };
    if (path === "/clinicians/s-desk/changes") return { changes: news, upTo: news.length ? "2026-12-26T13:23:00Z" : null };
    if (path === "/clinicians/s-desk/changes/seen") return { changes: (news = []), upTo: null };
    if (path.endsWith("/care-context"))
      return {
        form: { intakeFormId: "f-1", name: "Before", version: 1, fields: [{ id: "why", kind: "text", label: "What brings you in?" }] },
        answers: { why: "Chest pain" },
      };
    const step = path.match(/^\/appointments\/([^/]+)\/(arrive|no-show|start|complete)$/);
    const found = step && kept.find((a) => a.appointmentId === step[1]);
    if (step && found) {
      found.state = after[step[2] as string] as string;
      return {};
    }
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

beforeEach(() => {
  sessionStorage.setItem("atria.queue", "1");
});
afterEach(() => {
  api.mockReset();
});

const card = () => screen.findByRole("region", { name: "Selected visit" });
const list = () => screen.getByRole("list", { name: "Your visits" });

describe("doctorDay", () => {
  const at = Date.now();
  const day = (states: [string, number, string][]) =>
    doctorDay(
      states.map(([id, hours, state]) => {
        const start = at + hours * 3600_000;
        return {
          appointmentId: id,
          state,
          startAt: new Date(start).toISOString(),
          endAt: new Date(start + 1800_000).toISOString(),
        } as never;
      }),
      at,
    );

  it("puts the patient in consultation before anyone waiting", () => {
    const view = day([
      ["waiting", -1, "ARRIVED"],
      ["inside", -0.2, "IN_CONSULTATION"],
      ["later", 1, "BOOKED"],
    ]);
    expect(view.now).toMatchObject({ stage: "with", visit: { appointmentId: "inside" } });
    expect(view.see.map((v) => v.appointmentId)).toEqual(["waiting", "inside", "later"]);
  });

  it("then the earliest booked of those here, then the next expected, then nobody", () => {
    expect(
      day([
        ["second", -0.1, "ARRIVED"],
        ["first", -0.3, "ARRIVED"],
      ]).now,
    ).toMatchObject({
      stage: "ready",
      visit: { appointmentId: "first" },
    });
    expect(day([["later", 1, "BOOKED"]]).now?.stage).toBe("next");
    expect(
      day([
        ["gone", -1, "COMPLETED"],
        ["off", 1, "PATIENT_CANCELLED"],
      ]).now,
    ).toBeUndefined();
  });

  it("counts as seen only those who were attended", () => {
    const view = day([
      ["a", -3, "COMPLETED"],
      ["b", -2, "NO_SHOW"],
      ["c", -1, "CLINIC_CANCELLED"],
      ["d", -1, "AWAITING_FEEDBACK"],
    ]);
    expect(view.seen.map((v) => v.appointmentId)).toEqual(["a", "d"]);
  });
});

describe("the doctor's day", () => {
  it("fr_stf_01: reads the doctor's own calendar and never tells them their own name", async () => {
    respond();
    renderConsole(DOCTOR);
    expect(await card()).toHaveTextContent("With you now");
    expect(api).toHaveBeenCalledWith(`/clinicians/s-desk/calendar?from=${today()}&to=${today()}`);
    expect(api).not.toHaveBeenCalledWith(expect.stringContaining("/day?"));
    expect(await card()).not.toHaveTextContent("Dr ");
    expect(list()).not.toHaveTextContent("Dr ");
  });

  it("moves from one patient to the next: complete, then start", async () => {
    respond();
    renderConsole(DOCTOR);
    const user = userEvent.setup();
    await user.click(within(await card()).getByRole("button", { name: "Complete visit" }));
    expect(api).toHaveBeenCalledWith("/appointments/with/complete", { method: "POST" });
    await user.click(await screen.findByRole("button", { name: "Start consultation" }));
    expect(api).toHaveBeenCalledWith("/appointments/ready/start", { method: "POST" });
    expect(await screen.findByRole("button", { name: "Complete visit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Seen 2/ })).toBeInTheDocument();
  });

  it("fr_prv_10: reads the patient's answers only when the doctor opens them", async () => {
    respond();
    renderConsole(DOCTOR);
    const show = await screen.findByRole("button", { name: /Answers before the visit/ });
    expect(api).not.toHaveBeenCalledWith(expect.stringContaining("care-context"));
    await userEvent.setup().click(show);
    expect(await screen.findByText("Chest pain")).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith("/appointments/with/care-context");
  });

  it("asks about a visit nobody recorded, and takes the answer on its card", async () => {
    respond();
    renderConsole(DOCTOR);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "1 arrival to settle" }));
    await user.click(within(list()).getByRole("button", { name: "Did not come" }));
    expect(api).toHaveBeenCalledWith("/appointments/never/no-show", { method: "POST" });
    expect(await screen.findByText("Nothing left to check")).toBeInTheDocument();
  });

  it("gives no colour to a visit with nothing to do", async () => {
    respond();
    renderConsole(DOCTOR);
    expect(await card()).not.toHaveClass("now-calm");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Seen 1/ }));
    await user.click(within(list()).getByRole("button", { name: /Joel Essomba/ }));
    expect(await card()).toHaveClass("now-calm");
    expect(within(await card()).queryByRole("button")).not.toBeInTheDocument();
  });

  it("says when everyone is seen, and leads to tomorrow", async () => {
    respond([visit("seen", -1.5, "pp-joel", "COMPLETED")]);
    renderConsole(DOCTOR);
    expect(await screen.findByText("You have seen everyone booked today")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "See tomorrow" }));
    expect(screen.getByTestId("where")).toHaveTextContent(`/console?date=${shiftDate(today(), 1)}`);
  });

  it("explains an empty day and offers the doctor's hours", async () => {
    respond([]);
    renderConsole(DOCTOR);
    expect(await screen.findByText("Your patients for today will be here")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See your hours" })).toHaveAttribute("href", "/console/availability");
  });

  it("leads a general practitioner to the queue, with nothing to book", async () => {
    respond([], true);
    renderConsole(DOCTOR);
    expect(await screen.findByRole("link", { name: "Open the queue" })).toHaveAttribute("href", "/console/queue");
    expect(screen.queryByRole("link", { name: "Book a visit" })).not.toBeInTheDocument();
  });

  it("offers another try when the day cannot be read", async () => {
    respond();
    const answer = api.getMockImplementation();
    let down = true;
    api.mockImplementation(async (path: string) => {
      if (down && path.includes("/calendar")) throw new Error("down");
      return answer?.(path);
    });
    renderConsole(DOCTOR);
    const again = await screen.findByRole("button", { name: "Try again" });
    down = false;
    await userEvent.setup().click(again);
    expect(await card()).toBeInTheDocument();
  });
});

describe("what others changed in the doctor's hours (ADR 0040)", () => {
  afterEach(() => {
    news = [];
  });

  it("says who, what and from when, until the doctor has read it", async () => {
    news = NEWS;
    respond();
    renderConsole(DOCTOR);
    const card = await screen.findByRole("region", { name: "Your schedule changed" });
    expect(card).toHaveTextContent("Wednesday, 08:00 to 12:00 (was 08:00 to 15:30). Friday, Day off (was 08:00 to 15:30)");
    expect(card).toHaveTextContent("Leave added: Mon 4 Jan to Fri 8 Jan");
    expect(card).toHaveTextContent("Time no longer blocked: Tue 12 Jan, 10:00 to 11:00");
    expect(card).toHaveTextContent("Changed by Rose Obi, Sat 26 Dec, 14:23");
    expect(within(card).getByRole("link", { name: "See my hours" })).toHaveAttribute("href", "/console/availability");
    await userEvent.click(within(card).getByRole("button", { name: "Got it" }));
    expect(api).toHaveBeenCalledWith("/clinicians/s-desk/changes/seen", { method: "POST", json: { upTo: "2026-12-26T13:23:00Z" } });
    expect(screen.queryByText("Your schedule changed")).not.toBeInTheDocument();
  });

  it("stays when saying so did not go through", async () => {
    news = NEWS;
    respond();
    const answer = api.getMockImplementation() as (path: string) => Promise<unknown>;
    api.mockImplementation(async (path: string) => {
      if (path.endsWith("/seen")) throw new Error("offline");
      return answer(path);
    });
    renderConsole(DOCTOR);
    await userEvent.click(await screen.findByRole("button", { name: "Got it" }));
    expect(await screen.findByText("That did not go through.")).toBeInTheDocument();
    expect(screen.getByText("Your schedule changed")).toBeInTheDocument();
  });

  it("is not there when nobody changed anything", async () => {
    respond();
    renderConsole(DOCTOR);
    await screen.findAllByText("Brice Tagne");
    expect(screen.queryByText("Your schedule changed")).not.toBeInTheDocument();
  });
});
