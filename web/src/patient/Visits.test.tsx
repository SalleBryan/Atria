import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { ApiError } from "../api/client";
import "../i18n";
import { PatientDataProvider } from "./data";
import { Visits } from "./Visits";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  // The screens read whole lists through apiAll, which calls api from inside its module; route it to the stub.
  apiAll: (path: string) => api(path),
}));

const HOUR = 3600 * 1000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString().replace(/\.\d{3}Z$/, "Z");

function visit(id: string, hoursAhead: number, state = "BOOKED") {
  return {
    appointmentId: id,
    reference: `APT-${id}`,
    clinicId: "c-akwa",
    appointmentTypeId: "at-spec",
    clinicianProfileId: "s-mbarga",
    startAt: at(hoursAhead),
    endAt: at(hoursAhead + 0.5),
    state,
    channel: "ONLINE",
    createdAt: at(-48),
  };
}

function respond(appointments: unknown[], cancel = vi.fn((_path: string, _body: unknown) => ({ outcome: "CANCELLED_IN_WINDOW" }))) {
  api.mockImplementation(async (path: string, init: RequestInit & { json?: unknown } = {}) => {
    if (path.startsWith("/patients/me/appointments")) return { appointments };
    if (path === "/clinicians") {
      return {
        clinicians: [
          {
            clinicianProfileId: "s-mbarga",
            clinicId: "c-akwa",
            givenName: "Esther",
            familyName: "Mbarga",
            specialty: "Paediatrics",
            languages: [],
            qualifications: [],
            registrationYear: 2008,
            seniorityBand: "EXPERIENCED",
          },
        ],
      };
    }
    if (path === "/clinics")
      return {
        clinics: [
          { clinicId: "c-akwa", name: "Medical Outpatient Unit", address: "Example Town", phone: "+1 202 555 0147", openingHours: null },
        ],
      };
    if (path === "/appointment-types") {
      return {
        gridUnitMinutes: 10,
        appointmentTypes: [
          {
            appointmentTypeId: "at-spec",
            name: "First specialist consultation",
            serviceLine: "SPECIALIST",
            durationUnits: 3,
            bookableBy: "BOTH",
            cancellationWindowMinutes: 1440,
          },
          { appointmentTypeId: "at-proc", name: "Minor procedure", serviceLine: "PROCEDURE", durationUnits: 6, bookableBy: "STAFF" },
        ],
      };
    }
    if (init.method === "DELETE") return cancel(path, init.json);
    throw new Error(`unexpected ${path}`);
  });
  return cancel;
}

// A computer's window: the list and the chosen visit side by side. The one phone test narrows it.
beforeEach(() => {
  window.innerWidth = 1280;
});

function renderVisits(path = "/visits") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <PatientDataProvider>
        <Routes>
          <Route path="/visits" element={<Visits />} />
          <Route path="/visits/:id" element={<Visits />} />
        </Routes>
      </PatientDataProvider>
    </MemoryRouter>,
  );
}

describe("Visits", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists what is ahead and details the first", async () => {
    respond([visit("later", 200), visit("soon", 60)]);
    renderVisits();
    const list = await screen.findByRole("list", { name: "Coming up" });
    expect(within(list).getAllByRole("link")).toHaveLength(2);
    expect(screen.getByRole("region", { name: "Visit details" })).toHaveTextContent("APT-soon");
  });

  it("keeps cancelled and past visits under past", async () => {
    respond([visit("soon", 60), visit("gone", 80, "PATIENT_CANCELLED"), visit("before", -300, "COMPLETED")]);
    renderVisits("/visits?show=past");
    const list = await screen.findByRole("list", { name: "Past" });
    expect(within(list).getAllByRole("link")).toHaveLength(2);
    expect(list).toHaveTextContent("Cancelled");
  });

  it("cancels with the reason chosen, and says so", async () => {
    const cancel = respond([visit("soon", 60)]);
    renderVisits("/visits/soon?cancel=1");
    const dialog = await screen.findByRole("dialog", { name: "Cancel this visit?" });
    const user = userEvent.setup();
    await user.click(within(dialog).getByRole("radio", { name: "Schedule clash" }));
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(cancel).toHaveBeenCalledWith("/appointments/soon", { reason: "Schedule clash" });
    expect(await screen.findByText(/Visit APT-soon cancelled/)).toBeInTheDocument();
  });

  it("warns before confirming that a cancellation inside the window is late", async () => {
    respond([visit("tomorrow", 10)]);
    renderVisits("/visits/tomorrow?cancel=1");
    const dialog = await screen.findByRole("dialog", { name: "Cancel this visit?" });
    expect(dialog).toHaveTextContent("This will be recorded as late");
  });

  it("d_07: a time the hospital took away is never shown as late, and can be given up after it passes", async () => {
    respond([visit("lost", 2, "DISRUPTED")]);
    renderVisits("/visits/lost?cancel=1");
    const dialog = await screen.findByRole("dialog", { name: "Cancel this visit?" });
    expect(dialog).toHaveTextContent("Nothing is recorded against you");
    expect(dialog).not.toHaveTextContent("recorded as late");
    expect(dialog).toHaveTextContent("Full refund");
  });

  it("keeps someone who has just checked in under Upcoming", async () => {
    // Just after midnight, a few minutes ago would be yesterday.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-13T07:00:00Z") });
    onTestFinished(() => void vi.useRealTimers());
    respond([{ ...visit("here", 0, "ARRIVED"), sessionId: "se-1", position: 4, startAt: at(-0.1), endAt: at(0.4) }]);
    renderVisits("/visits");
    const list = await screen.findByRole("list", { name: "Coming up" });
    expect(within(list).getByRole("link")).toHaveTextContent("Checked in");
  });

  it("offers no cancel for a visit that is over", async () => {
    respond([visit("before", -300, "COMPLETED")]);
    renderVisits("/visits/before");
    await screen.findByRole("region", { name: "Visit details" });
    expect(screen.queryByRole("button", { name: "Cancel visit" })).not.toBeInTheDocument();
  });
});

describe("Visits that need the patient's answer", () => {
  beforeEach(() => vi.clearAllMocks());
  const procedure = (id: string, hours: number, state: string) => ({ ...visit(id, hours, state), appointmentTypeId: "at-proc" });

  it("come first under their own heading, whatever their date", async () => {
    respond([visit("soon", 30), visit("lost", 90, "DISRUPTED"), procedure("placed", 200, "BOOKED")]);
    renderVisits();
    const asking = await screen.findByRole("list", { name: "Needs your answer" });
    expect(within(asking).getAllByRole("link")).toHaveLength(2);
    expect(asking).toHaveTextContent(/no longer works/);
    expect(asking).toHaveTextContent("Confirm the time");
    expect(asking).not.toHaveTextContent("Confirmed");
    expect(within(screen.getByRole("list", { name: "Coming up" })).getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("region", { name: "Visit details" })).toHaveTextContent("APT-lost");
  });

  it("have no heading when nothing is asked", async () => {
    respond([visit("soon", 30)]);
    renderVisits();
    await screen.findByRole("list", { name: "Coming up" });
    expect(screen.queryByText("Needs your answer")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Coming up" })).not.toBeInTheDocument();
  });

  it("on a phone the card opens the visit, which leads with the answer and still lets the patient cancel", async () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      respond([visit("lost", 90, "DISRUPTED")]);
      renderVisits();
      const asking = await screen.findByRole("list", { name: "Needs your answer" });
      expect(screen.queryByRole("region", { name: "Visit details" })).not.toBeInTheDocument();
      await userEvent.click(within(asking).getByRole("link", { name: /Choose a new time/ }));
      const page = screen.getByRole("region", { name: "Visit details" });
      expect(within(page).getByRole("heading", { name: "Choose a new time" })).toBeInTheDocument();
      expect(within(page).getByRole("link", { name: "Back to my visits" })).toHaveAttribute("href", "/visits");
      await userEvent.click(within(page).getByRole("button", { name: "Cancel visit" }));
      expect(await screen.findByRole("dialog", { name: "Cancel this visit?" })).toBeInTheDocument();
    } finally {
      window.innerWidth = width;
    }
  });

  it("a placed procedure is confirmed from the top of its page, and cannot be moved here", async () => {
    respond([procedure("placed", 60, "BOOKED")]);
    const base = api.getMockImplementation() as (path: string, init?: RequestInit) => Promise<unknown>;
    api.mockImplementation(async (path: string, init: RequestInit = {}) =>
      path === "/appointments/placed/confirm" ? procedure("placed", 60, "CONFIRMED") : base(path, init),
    );
    renderVisits("/visits/placed");
    const confirm = await screen.findByRole("button", { name: "Confirm the time" });
    expect(screen.queryByRole("button", { name: "Move visit" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel visit" })).toBeInTheDocument();
    await userEvent.click(confirm);
    expect(api).toHaveBeenCalledWith("/appointments/placed/confirm", { method: "POST" });
  });

  it.each(["REQUESTED", "DECLINED"])("adr_0026: an old procedure request (%s) is closed, and leads to a doctor", async (state) => {
    respond([procedure("asked", -90 * 24, state)]);
    renderVisits("/visits/asked");
    expect(await screen.findByRole("link", { name: "See a doctor" })).toHaveAttribute("href", "/find-care/queue");
    expect(screen.queryByText(/sizes the procedure|To be set/)).not.toBeInTheDocument();
  });

  it("after an answer stays on that visit, and says what was done there only", async () => {
    let list = [visit("soon", 30), visit("lost", 90, "DISRUPTED")];
    respond([]);
    const base = api.getMockImplementation() as (path: string, init?: RequestInit) => Promise<unknown>;
    const tomorrow = clockDate(1);
    const slot = { startAt: `${tomorrow}T10:00:00Z`, endAt: `${tomorrow}T10:30:00Z` };
    api.mockImplementation(async (path: string, init: RequestInit = {}) => {
      if (path.startsWith("/patients/me/appointments")) return { appointments: list };
      if (path.includes("/slots")) return { days: { [tomorrow]: [slot] } };
      if (path === "/appointments/lost/reschedule") {
        const moved = { ...visit("lost", 90), ...slot };
        list = [visit("soon", 2), moved];
        return moved;
      }
      return base(path, init);
    });
    // The list opens on the visit that asks; once answered it is no longer the first.
    renderVisits();
    await userEvent.click(await screen.findByRole("button", { name: /11:00/ }));
    expect(await screen.findByText(/Your reference stays APT-lost/)).toBeInTheDocument();
    const detail = () => screen.getByRole("region", { name: "Visit details" });
    expect(within(detail()).getAllByText("APT-lost")).toHaveLength(1);
    const links = within(screen.getByRole("list", { name: "Coming up" })).getAllByRole("link");
    await userEvent.click(links[0]!);
    expect(within(detail()).getByText("APT-soon")).toBeInTheDocument();
    expect(screen.queryByText(/Your reference stays/)).not.toBeInTheDocument();
  });

  it("a procedure that lost its time sends the patient to the unit, not to times they may not book", async () => {
    respond([procedure("lost", 60, "DISRUPTED")]);
    renderVisits("/visits/lost");
    expect(await screen.findByRole("link", { name: /Call \+1 202 555 0147/ })).toHaveAttribute("href", "tel:+12025550147");
    expect(screen.queryByRole("button", { name: "Other times" })).not.toBeInTheDocument();
    expect(api.mock.calls.some(([path]) => String(path).includes("/slots"))).toBe(false);
  });
});

describe("Visits with nowhere to come to", () => {
  beforeEach(() => vi.clearAllMocks());

  it("an account with no visits is shown how to book", async () => {
    respond([]);
    renderVisits();
    expect(await screen.findByText("No visits yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See a doctor" })).toHaveAttribute("href", "/find-care/queue");
    expect(screen.getByRole("link", { name: "Find care" })).toHaveAttribute("href", "/find-care");
  });

  it.each(["PATIENT_CANCELLED", "CLINIC_CANCELLED"])("a %s visit says not to come and gives no start time", async (state) => {
    respond([visit("gone", 60, state)]);
    renderVisits("/visits/gone");
    const detail = await screen.findByRole("region", { name: "Visit details" });
    expect(detail).toHaveTextContent("You do not need to come for it");
    expect(within(detail).getByRole("heading", { name: /^Was / })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Get directions" })).not.toBeInTheDocument();
  });
});

function respondAlso(appointments: unknown[], extra: (path: string, init: RequestInit & { json?: unknown }) => unknown) {
  respond(appointments);
  const base = api.getMockImplementation() as (path: string, init?: RequestInit & { json?: unknown }) => Promise<unknown>;
  api.mockImplementation(async (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const answer = extra(path, init);
    return answer === undefined ? base(path, init) : answer;
  });
}

describe("Visits after booking (wave 2)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("the patient confirms a booked visit, once", async () => {
    const booked = visit("soon", 60);
    respondAlso([booked], (path, init) =>
      path === "/appointments/soon/confirm" && init.method === "POST" ? { ...booked, state: "CONFIRMED" } : undefined,
    );
    renderVisits("/visits/soon");
    await userEvent.click(await screen.findByRole("button", { name: "I'll be there" }));
    expect(api).toHaveBeenCalledWith("/appointments/soon/confirm", { method: "POST" });
    expect(await screen.findByText(/The unit knows you are coming/)).toBeInTheDocument();
  });

  it("fr_vis_07: moves a visit to a free time and keeps the reference", async () => {
    const booked = visit("soon", 60);
    const tomorrow = clockDate(1);
    const slot = { startAt: `${tomorrow}T09:00:00Z`, endAt: `${tomorrow}T09:30:00Z` };
    respondAlso([booked], (path, init) => {
      if (path.includes("/slots")) {
        const days: Record<string, unknown[]> = {};
        days[tomorrow] = [slot];
        return { days };
      }
      if (path === "/appointments/soon/reschedule" && init.method === "POST")
        return { ...booked, state: "RESCHEDULED", startAt: slot.startAt };
      return undefined;
    });
    renderVisits("/visits/soon?move=1");
    const dialog = await screen.findByRole("dialog", { name: "Move this visit" });
    const user = userEvent.setup();
    await user.click(await within(dialog).findByRole("radio", { name: "10:00" }));
    await user.click(within(dialog).getByRole("button", { name: /^Move to 10:00/ }));
    expect(api).toHaveBeenCalledWith("/appointments/soon/reschedule", { method: "POST", json: { startAt: slot.startAt } });
    expect(await screen.findByText(/Your reference stays APT-soon/)).toBeInTheDocument();
  });
});

describe("An answer that never came back", () => {
  beforeEach(() => vi.clearAllMocks());
  const dropped = () => {
    throw new ApiError(0, "No answer from Atria.", undefined, true);
  };

  it("a cancellation that went through is shown as done", async () => {
    const cancel = vi.fn(dropped);
    respondAlso([visit("soon", 60)], (path, init) => {
      if (path !== "/appointments/soon") return undefined;
      return init.method === "DELETE" ? cancel() : visit("soon", 60, "PATIENT_CANCELLED");
    });
    renderVisits("/visits/soon?cancel=1");
    const dialog = await screen.findByRole("dialog", { name: "Cancel this visit?" });
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(await screen.findByText(/Visit APT-soon cancelled/)).toBeInTheDocument();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("a move nobody can vouch for is never said to have changed nothing", async () => {
    const tomorrow = clockDate(1);
    const slot = { startAt: `${tomorrow}T09:00:00Z`, endAt: `${tomorrow}T09:30:00Z` };
    respondAlso([visit("soon", 60)], (path, init) => {
      if (path.includes("/slots")) return { days: { [tomorrow]: [slot] } };
      if (path === "/appointments/soon/reschedule" && init.method === "POST") return dropped();
      if (path === "/appointments/soon") return dropped();
      return undefined;
    });
    renderVisits("/visits/soon?move=1");
    const dialog = await screen.findByRole("dialog", { name: "Move this visit" });
    const user = userEvent.setup();
    await user.click(await within(dialog).findByRole("radio", { name: "10:00" }));
    await user.click(within(dialog).getByRole("button", { name: /^Move to 10:00/ }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "We did not hear back, so it may have gone through. Look at what is shown now before you try again.",
    );
    expect(dialog).not.toHaveTextContent("Nothing was changed");
  });
});

describe("Looking through many visits", () => {
  beforeEach(() => vi.clearAllMocks());

  it("has no search until there are enough visits to look through", async () => {
    respond([visit("soon", 60)]);
    renderVisits();
    await screen.findByRole("list", { name: "Coming up" });
    expect(screen.queryByRole("combobox", { name: "Search my visits" })).not.toBeInTheDocument();
  });

  it("finds one by its reference, and says when nothing matches", async () => {
    respond(Array.from({ length: 8 }, (_, n) => visit(`v${n}`, 48 + n * 24)));
    renderVisits();
    const search = await screen.findByRole("combobox", { name: "Search my visits" });
    await userEvent.type(search, "APT-v5");
    expect(within(screen.getByRole("list", { name: "Coming up" })).getAllByRole("link")).toHaveLength(1);
    await userEvent.clear(search);
    await userEvent.type(search, "zzzz");
    expect(screen.getByText("No visit matches")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear search and filters" }));
    expect(within(screen.getByRole("list", { name: "Coming up" })).getAllByRole("link").length).toBeGreaterThan(1);
  });
});

describe("Visits when another list will not load", () => {
  beforeEach(() => vi.clearAllMocks());

  it("are still shown", async () => {
    respondAlso([visit("soon", 60)], (path) => {
      if (path === "/clinicians") throw new Error("down");
      return undefined;
    });
    renderVisits();
    expect(await screen.findByRole("list", { name: "Coming up" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Visit details" })).toHaveTextContent("APT-soon");
  });
});

/** The clinic's date some days from now, yyyy-mm-dd. */
function clockDate(daysAhead: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Douala" }).format(new Date(Date.now() + daysAhead * 24 * HOUR));
}

describe("A disrupted visit (wave 3)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fr_stf_10: offers the next times and books one in a tap", async () => {
    const disrupted = visit("soon", 60, "DISRUPTED");
    const tomorrow = clockDate(1);
    const slot = { startAt: `${tomorrow}T10:00:00Z`, endAt: `${tomorrow}T10:30:00Z` };
    respond([disrupted]);
    const base = api.getMockImplementation() as (path: string, init?: RequestInit & { json?: unknown }) => Promise<unknown>;
    api.mockImplementation(async (path: string, init: RequestInit & { json?: unknown } = {}) => {
      if (path.includes("/slots")) return { days: { [tomorrow]: [slot] } };
      if (path === "/appointments/soon/reschedule") return { ...disrupted, state: "BOOKED", startAt: slot.startAt };
      return base(path, init);
    });
    renderVisits("/visits/soon");
    expect(await screen.findByText(/can no longer see you/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: /11:00/ }));
    expect(api).toHaveBeenCalledWith("/appointments/soon/reschedule", { method: "POST", json: { startAt: slot.startAt } });
    expect(await screen.findByText(/Your reference stays APT-soon/)).toBeInTheDocument();
  });
});
