import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { clock, PatientDataProvider } from "./data";
import { FindCare } from "./FindCare";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  // The screens read whole lists through apiAll, which calls api from inside its module; route it to the stub.
  apiAll: (path: string) => api(path),
}));

const DAY = 24 * 3600 * 1000;
/** A start well inside the week shown, on the clinic's clock. */
const START = new Date(Math.ceil((Date.now() + 2 * DAY) / 600000) * 600000).toISOString().replace(/\.\d{3}Z$/, "Z");
const END = new Date(Date.parse(START) + 30 * 60000).toISOString().replace(/\.\d{3}Z$/, "Z");

const CLINICIANS = [
  {
    clinicianProfileId: "s-mbarga",
    clinicId: "c-akwa",
    givenName: "Esther",
    familyName: "Mbarga",
    specialty: "Paediatrics",
    languages: ["fr", "en"],
    qualifications: [],
    registrationYear: 2008,
    seniorityBand: "EXPERIENCED",
  },
  {
    clinicianProfileId: "s-nkoulou",
    clinicId: "c-akwa",
    givenName: "Jean-Paul",
    familyName: "Nkoulou",
    specialty: "Cardiology",
    languages: ["fr"],
    qualifications: [],
    registrationYear: 1999,
    seniorityBand: "SENIOR",
  },
];

const place = (days: number, remaining: number) => ({
  sessionId: `se-${days}`,
  clinicId: "c-akwa",
  sessionDate: clock.isoDate(new Date(Date.now() + days * DAY)),
  startTime: "07:30",
  endTime: "12:00",
  capacity: 20,
  issuedTickets: 20 - remaining,
  remaining,
  partOfDay: "MORNING",
  status: "OPEN",
});

function respond(book: (body: unknown, init: RequestInit) => unknown, sessions: () => unknown[] = () => []) {
  api.mockImplementation(async (path: string, init: RequestInit & { json?: unknown } = {}) => {
    if (path.startsWith("/patients/me/appointments")) return { appointments: [] };
    if (path === "/clinicians") return { clinicians: CLINICIANS };
    if (path === "/clinics")
      return {
        clinics: [{ clinicId: "c-akwa", name: "Medical Outpatient Unit", address: "Example Town", phone: null, openingHours: null }],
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
            maxAdvanceDays: 60,
          },
          {
            appointmentTypeId: "at-general",
            name: "General consultation",
            serviceLine: "GENERAL",
            durationUnits: null,
            bookableBy: "BOTH",
          },
        ],
      };
    }
    if (path === "/clinics/c-akwa/sessions") return { sessions: sessions() };
    if (path.includes("/slots")) {
      const ask = new URLSearchParams(path.split("?")[1]);
      const date = ask.get("date");
      if (!date) return { days: { [START.slice(0, 10)]: [{ startAt: START, endAt: END }] } };
      return { slots: date === START.slice(0, 10) ? [{ startAt: START, endAt: END }] : [] };
    }
    if (path === "/appointments" && init.method === "POST") return book(init.json, init);
    throw new Error(`unexpected ${path}`);
  });
}

function Landed() {
  const location = useLocation();
  return <p data-testid="landed">{location.pathname}</p>;
}

function renderFindCare() {
  return render(
    <MemoryRouter initialEntries={["/find-care"]}>
      <PatientDataProvider>
        <Routes>
          <Route path="/find-care" element={<FindCare />} />
          <Route path="*" element={<Landed />} />
        </Routes>
      </PatientDataProvider>
    </MemoryRouter>,
  );
}

async function chooseTheTime() {
  const user = userEvent.setup();
  const time = await screen.findByRole("radio", { name: /^\d\d:\d\d$/ }, { timeout: 4000 });
  await user.click(time);
  return user;
}

describe("FindCare", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists the directory and offers only specialist visits a patient can book", async () => {
    respond(() => ({}));
    renderFindCare();
    const list = await screen.findByRole("list", { name: "Clinicians" });
    expect(within(list).getByText("Dr Esther Mbarga")).toBeInTheDocument();
    expect(within(list).getByText("Dr Jean-Paul Nkoulou")).toBeInTheDocument();
    // One specialist type only, so no switch; the general queue is Phase 2.
    expect(screen.queryByRole("radiogroup", { name: "Kind of visit" })).not.toBeInTheDocument();
  });

  it("puts general care first and says when the next places are", async () => {
    respond(
      () => ({}),
      () => [place(0, 0), place(1, 6)],
    );
    renderFindCare();
    const routes = await screen.findByRole("navigation", { name: "Other ways to be seen" });
    expect(await within(routes).findByText("Next places tomorrow, morning")).toBeInTheDocument();
    const [first, ...others] = within(routes).getAllByRole("link");
    expect(first).toHaveTextContent("See a doctor");
    expect(first).toHaveAttribute("href", "/find-care/queue");
    // A procedure is booked by staff, never asked for here (ADR 0025).
    expect(others).toHaveLength(0);
    expect(screen.queryByText(/procedure/i)).not.toBeInTheDocument();
  });

  it("says nothing about places when the sessions could not be read", async () => {
    respond(
      () => ({}),
      () => {
        throw new Error("down");
      },
    );
    renderFindCare();
    const general = await screen.findByRole("link", { name: /See a doctor/ });
    await waitFor(() => expect(general).not.toHaveTextContent(/places/));
    expect(general).not.toHaveTextContent(/full|published/);
  });

  it("tells how the fee can be paid before booking, without promising mobile money", async () => {
    respond(() => ({}));
    renderFindCare();
    expect(await screen.findByText(/Nothing is charged now\. You can pay at the hospital\. If it takes mobile money/)).toBeInTheDocument();
  });

  it("narrows by specialty", async () => {
    respond(() => ({}));
    renderFindCare();
    await userEvent.setup().click(await screen.findByRole("radio", { name: "Cardiology" }));
    const list = screen.getByRole("list", { name: "Clinicians" });
    expect(within(list).queryByText("Dr Esther Mbarga")).not.toBeInTheDocument();
    expect(within(list).getByText("Dr Jean-Paul Nkoulou")).toBeInTheDocument();
  });

  it("books the chosen time with an idempotency key, then shows the booking", async () => {
    const book = vi.fn(() => ({ appointmentId: "a-new", startAt: START, endAt: END, state: "BOOKED" }));
    respond(book);
    renderFindCare();
    const user = await chooseTheTime();
    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByTestId("landed")).toHaveTextContent("/booked/a-new");
    expect(book).toHaveBeenCalledWith(
      { appointmentTypeId: "at-spec", clinicianProfileId: "s-mbarga", startAt: START },
      expect.objectContaining({ headers: { "Idempotency-Key": expect.any(String) } }),
    );
  });

  it("offers the closest openings when somebody else took the time", async () => {
    const { ApiError } = await import("../api/client");
    respond(() => {
      throw new ApiError(409, "that time has just been taken");
    });
    renderFindCare();
    const user = await chooseTheTime();
    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByRole("heading", { name: "Someone took that slot." })).toBeInTheDocument();
    expect(screen.getByLabelText("The time that was taken")).toHaveTextContent("TAKEN");
    // The one free time was the taken one, so nothing else is offered.
    await waitFor(() => expect(screen.getByText("No other openings in this range")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Hold this slot" })).toBeDisabled();
  });

  it("keeps booking unavailable until a time is chosen", async () => {
    respond(() => ({}));
    renderFindCare();
    expect(await screen.findByRole("button", { name: "Book appointment" })).toBeDisabled();
    expect(
      screen.getByText((_, element) => element?.className === "dock-title" && element.textContent === "Pick a time above to continue"),
    ).toBeInTheDocument();
  });

  it("keeps the chosen time when the connection drops while booking, and a retry sends the same key", async () => {
    const { ApiError } = await import("../api/client");
    let calls = 0;
    const book = vi.fn(() => {
      calls += 1;
      if (calls === 1) throw new ApiError(0, "down", undefined, true);
      return { appointmentId: "a-new", startAt: START, endAt: END, state: "BOOKED" };
    });
    respond(book);
    renderFindCare();
    const user = await chooseTheTime();
    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByText(/cannot tell whether it went through/)).toBeInTheDocument();
    expect(screen.getByText(/it will not book twice/)).toBeInTheDocument();
    // Still on the same screen, same time still chosen, nothing sent again by itself.
    expect(screen.queryByRole("heading", { name: "Someone took that slot." })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^\d\d:\d\d$/ })).toBeChecked();
    expect(book).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByTestId("landed")).toHaveTextContent("/booked/a-new");
    expect(book).toHaveBeenCalledTimes(2);
    const keys = (book.mock.calls as unknown as [unknown, { headers: Record<string, string> }][]).map(
      ([, init]) => init.headers["Idempotency-Key"],
    );
    expect(keys[0]).toBe(keys[1]);
  });

  it("does not call a dropped connection a taken slot", async () => {
    const { ApiError } = await import("../api/client");
    respond(() => {
      throw new ApiError(0, "down");
    });
    renderFindCare();
    const user = await chooseTheTime();
    await user.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByText(/You are offline, so nothing was sent/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Someone took that slot." })).not.toBeInTheDocument();
  });

  it("offers Try again when the directory could not be loaded", async () => {
    const { ApiError } = await import("../api/client");
    api.mockRejectedValue(new ApiError(0, "down"));
    renderFindCare();
    expect(await screen.findByText(/We could not reach Atria/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
