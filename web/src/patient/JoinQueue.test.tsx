import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import "../i18n";
import { ApiError } from "../api/client";
import { clock, PatientDataProvider } from "./data";
import { FindCare } from "./FindCare";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  apiAll: (path: string) => api(path),
}));

const DAY = 24 * 3600 * 1000;
const dateIn = (days: number) => clock.isoDate(new Date(Date.now() + days * DAY));

function session(days: number, part: "MORNING" | "AFTERNOON", remaining: number) {
  return {
    sessionId: `se-${days}-${part}`,
    clinicId: "c-opd",
    sessionDate: dateIn(days),
    startTime: part === "MORNING" ? "07:30" : "13:00",
    endTime: part === "MORNING" ? "12:00" : "16:30",
    capacity: 30,
    issuedTickets: 30 - remaining,
    remaining,
    partOfDay: part,
    status: "OPEN",
  };
}

function respond({
  sessions,
  take = () => ({ appointmentId: "a-new" }),
  fee = 1500,
}: {
  sessions: () => unknown[];
  take?: () => unknown;
  fee?: number | null;
}) {
  api.mockImplementation(async (path: string, init: RequestInit = {}) => {
    if (path.startsWith("/patients/me/appointments")) return { appointments: [] };
    if (path === "/clinicians") return { clinicians: [] };
    if (path === "/clinics") return { clinics: [{ clinicId: "c-opd", name: "Outpatient Department" }] };
    if (path === "/appointment-types") {
      return {
        gridUnitMinutes: 10,
        appointmentTypes: [
          {
            appointmentTypeId: "at-general",
            name: "General consultation",
            serviceLine: "GENERAL",
            feeAmountMinor: fee,
            feeCurrency: "XAF",
          },
        ],
      };
    }
    if (path === "/clinics/c-opd/sessions") return { sessions: sessions() };
    if (path.endsWith("/tickets") && init.method === "POST") return take();
    throw new Error(`unexpected ${path}`);
  });
}

function Landed() {
  return <p data-testid="landed">{useLocation().pathname}</p>;
}

function open(at = "/find-care/queue") {
  render(
    <MemoryRouter initialEntries={[at]}>
      <PatientDataProvider>
        <Routes>
          <Route path="/find-care/queue" element={<FindCare queue />} />
          <Route path="*" element={<Landed />} />
        </Routes>
      </PatientDataProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const part = (name: RegExp) => within(screen.getByRole("radiogroup", { name: "Part of the day" })).getByRole("radio", { name });

describe("JoinQueue", () => {
  beforeEach(() => vi.clearAllMocks());

  it("takes a place in two taps, on the first day with one", async () => {
    respond({ sessions: () => [session(0, "MORNING", 8), session(0, "AFTERNOON", 20), session(1, "MORNING", 20)] });
    const user = open();
    await screen.findByRole("radiogroup", { name: "Part of the day" });
    expect(screen.getByRole("button", { name: "Take a place" })).toBeDisabled();
    await user.click(part(/Morning/));
    await user.click(screen.getByRole("button", { name: "Take a place" }));
    expect(await screen.findByTestId("landed")).toHaveTextContent("/visits/a-new");
    expect(api).toHaveBeenCalledWith("/sessions/se-0-MORNING/tickets", { method: "POST" });
  });

  it("says at the top where the next places are on the day chosen", async () => {
    respond({ sessions: () => [session(0, "MORNING", 8), session(1, "MORNING", 0), session(1, "AFTERNOON", 4)] });
    const user = open();
    expect(await screen.findByRole("heading", { name: "Today, morning" })).toBeInTheDocument();
    await user.click(within(screen.getByRole("radiogroup", { name: "Day" })).getAllByRole("radio")[1]!);
    expect(screen.getByRole("heading", { name: "Tomorrow, afternoon" })).toBeInTheDocument();
    // Two sessions that day, so nothing is taken for the patient.
    expect(screen.getByRole("button", { name: "Take a place" })).toBeDisabled();
  });

  it("has nothing to choose on a day with a single session, and says which place it is", async () => {
    respond({ sessions: () => [session(0, "MORNING", 8)] });
    open();
    expect(await screen.findByText("Place 23")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Take a place" })).toBeEnabled();
  });

  it("tells the fee and that nothing is charged now, and never promises mobile money", async () => {
    respond({ sessions: () => [session(0, "MORNING", 8)] });
    open();
    expect(await screen.findByText("Visit fee 1,500 XAF")).toBeInTheDocument();
    expect(screen.getByText(/Nothing is charged now\. You can pay at the hospital\. If it takes mobile money/)).toBeInTheDocument();
    expect(screen.queryByText(/does not collect payment/)).not.toBeInTheDocument();
  });

  it("says the desk tells the fee when none is set", async () => {
    respond({ sessions: () => [session(0, "MORNING", 8)], fee: null });
    open();
    expect(await screen.findByText("The desk tells you the visit fee")).toBeInTheDocument();
  });

  it("says when the next places are once today's sessions are over", async () => {
    respond({ sessions: () => [session(1, "MORNING", 0), session(1, "AFTERNOON", 4)] });
    open();
    expect(await screen.findByText("No more places today".toUpperCase())).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tomorrow, afternoon" })).toBeInTheDocument();
    expect(part(/Morning/)).toBeDisabled();
    expect(part(/Afternoon/)).toBeEnabled();
  });

  it("tells a full day from a day that is over", async () => {
    respond({ sessions: () => [session(0, "AFTERNOON", 0), session(1, "MORNING", 4)] });
    open();
    expect(await screen.findByText("Today is full".toUpperCase())).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tomorrow, morning" })).toBeInTheDocument();
  });

  it("says so when every session is full, and offers nothing to take", async () => {
    respond({ sessions: () => [session(0, "MORNING", 0), session(1, "MORNING", 0)] });
    open();
    expect(await screen.findByRole("heading", { name: "Every session is full" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Take a place" })).not.toBeInTheDocument();
  });

  it("says so when nothing is published", async () => {
    respond({ sessions: () => [] });
    open();
    expect(await screen.findByRole("heading", { name: "No sessions yet" })).toBeInTheDocument();
  });

  it("offers Try again when the sessions could not be read", async () => {
    let down = true;
    respond({
      sessions: () => {
        if (down) throw new ApiError(0, "down");
        return [session(0, "MORNING", 8)];
      },
    });
    const user = open();
    expect(await screen.findByText(/The sessions could not be loaded/)).toBeInTheDocument();
    down = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("radiogroup", { name: "Part of the day" })).toBeInTheDocument();
  });

  it("keeps the reason when a place is refused, and stops offering a session that filled up", async () => {
    let left = 1;
    respond({
      sessions: () => [session(0, "MORNING", left), session(0, "AFTERNOON", 5)],
      take: () => {
        left = 0;
        throw new ApiError(409, "that session is full");
      },
    });
    const user = open();
    await screen.findByRole("radiogroup", { name: "Part of the day" });
    await user.click(part(/Morning/));
    await user.click(screen.getByRole("button", { name: "Take a place" }));
    expect(await screen.findByText("That session is full. No place was taken.")).toBeInTheDocument();
    await waitFor(() => expect(part(/Morning/)).toBeDisabled());
    expect(screen.getByText("That session is full. No place was taken.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Take a place" })).toBeDisabled();
  });
});

describe("JoinQueue where more than one unit has sessions", () => {
  beforeEach(() => vi.clearAllMocks());

  function twoUnits(other: () => unknown[]) {
    respond({ sessions: () => [session(1, "MORNING", 8)] });
    const one = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/clinics") {
        return {
          clinics: [
            { clinicId: "c-opd", name: "Outpatient Department" },
            { clinicId: "c-annex", name: "Town Annex" },
          ],
        };
      }
      if (path === "/clinics/c-annex/sessions") return { sessions: other() };
      return one(path, init);
    });
  }
  const annex = () => [{ ...session(0, "AFTERNOON", 4), sessionId: "se-annex", clinicId: "c-annex", endTime: "23:59" }];

  it("lets the patient choose the unit, starting with the soonest place", async () => {
    twoUnits(annex);
    const user = open();
    const units = await screen.findByRole("radiogroup", { name: "Where" });
    expect(within(units).getByRole("radio", { name: "Town Annex" })).toHaveAttribute("aria-checked", "true");
    await user.click(within(units).getByRole("radio", { name: "Outpatient Department" }));
    expect(within(units).getByRole("radio", { name: "Outpatient Department" })).toHaveAttribute("aria-checked", "true");
    await user.click(part(/Morning/));
    await user.click(screen.getByRole("button", { name: "Take a place" }));
    expect(api).toHaveBeenCalledWith("/sessions/se-1-MORNING/tickets", { method: "POST" });
  });

  it("does not ask when only one has any, wherever it stands in the list", async () => {
    twoUnits(() => []);
    open();
    await screen.findByRole("radiogroup", { name: "Part of the day" });
    expect(screen.queryByRole("radiogroup", { name: "Where" })).not.toBeInTheDocument();
  });

  it("still offers one unit when the other cannot be read", async () => {
    twoUnits(() => {
      throw new Error("down");
    });
    open();
    expect(await screen.findByRole("radiogroup", { name: "Part of the day" })).toBeInTheDocument();
  });
});
