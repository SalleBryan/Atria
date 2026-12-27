import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { Feedback, type FeedbackRead } from "./Feedback";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), api }));
vi.mock("./data", async (original) => ({
  ...(await original<typeof import("./data")>()),
  useStaffData: () => ({ state: { status: "ready", data: { clinics: [{ clinicId: "u-1", name: "Internal Medicine" }] } } }),
}));

const FEW = { answers: 3, enough: false, waitingScore: null, clarityScore: null, respectScore: null, wouldReturnPercent: null };
const MANY = { answers: 12, enough: true, waitingScore: 3.4, clarityScore: 4.5, respectScore: 5, wouldReturnPercent: 88 };
const CONCERN = {
  appointmentId: "a-9",
  reference: "RHB-7F3K",
  visitDay: "2026-12-20",
  clinicId: "u-1",
  clinicianProfileId: "c-1",
  comment: "My bag was taken.",
  handledAt: null,
};
const HOSPITAL: FeedbackRead = {
  scope: "tenant",
  on: true,
  least: 5,
  total: MANY,
  clinicians: [
    { ...MANY, clinicianProfileId: "c-1", name: "Marie Nkeng" },
    { ...FEW, clinicianProfileId: "c-2", name: "Paul Tabi" },
  ],
  units: [{ ...MANY, clinicId: "u-1", name: "Internal Medicine" }],
  comments: ["Everybody was kind."],
  concerns: [CONCERN],
};

function show(role: string, read: FeedbackRead | Error, me: Partial<Me> = {}) {
  api.mockImplementation(async (path: string) => {
    if (path.includes("/handled")) return { appointmentId: "a-9", handledAt: "2026-12-27T09:00:00Z" };
    if (read instanceof Error) throw read;
    return read;
  });
  const signedIn = { roles: [role], staffId: "s-1", clinicId: "u-1", qualityProgramme: true, ...me } as Me;
  render(
    <SessionContext.Provider value={{ state: { status: "signed-in", me: signedIn, audience: "staff" } } as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={["/console/feedback"]}>
          <Routes>
            <Route path="/console" element={<p>The schedule</p>} />
            <Route path="/console/feedback" element={<Feedback />} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  api.mockReset();
  localStorage.clear();
});

describe("what patients say, to staff", () => {
  it("is not the front desk's to read, nor anybody's where the hospital does not ask", () => {
    show("RECEPTIONIST", HOSPITAL);
    expect(screen.getByText("The schedule")).toBeInTheDocument();
    show("CLINICIAN", HOSPITAL, { qualityProgramme: false });
    expect(screen.getAllByText("The schedule")).toHaveLength(2);
    expect(api).not.toHaveBeenCalled();
  });

  it("gives a doctor their averages and comments, and no name, day or concern", async () => {
    show("CLINICIAN", { scope: "own", on: true, least: 5, total: MANY, comments: ["Thank you."] });
    expect(await screen.findByText("88%")).toBeInTheDocument();
    expect(screen.getByText("4.5")).toBeInTheDocument();
    expect(screen.getByText("Thank you.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Concerns/ })).not.toBeInTheDocument();
  });

  it("shows how many answered and no average while they are few", async () => {
    show("CLINICIAN", { scope: "own", on: true, least: 5, total: FEW, comments: [] });
    expect(await screen.findByText(/patients have answered. Averages appear from 5/)).toBeInTheDocument();
    expect(screen.queryByText("Average scores")).not.toBeInTheDocument();
    expect(screen.getByText(/Comments appear once 5 patients/)).toBeInTheDocument();
  });

  it("lists doctors by name, with figures only where enough answered", async () => {
    const user = show("TENANT_ADMIN", HOSPITAL);
    await user.click(await screen.findByRole("button", { name: "Doctors" }));
    const cards = screen.getAllByRole("article");
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["Marie Nkeng", "Paul Tabi"]);
    expect(within(cards[0]!).getByText("88% of 12 patients would come back")).toBeInTheDocument();
    expect(within(cards[1]!).getByText(/3 answers so far/)).toBeInTheDocument();
  });

  it("puts a concern with its visit first, and marks it looked into", async () => {
    const user = show("TENANT_ADMIN", HOSPITAL);
    const card = await screen.findByRole("article", { name: "RHB-7F3K" });
    expect(within(card).getByText("Sunday 20 December, Marie Nkeng, Internal Medicine")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Open the visit" })).toHaveAttribute("href", "/console/visits/a-9");
    await user.click(within(card).getByRole("button", { name: "I looked into it" }));
    expect(api).toHaveBeenCalledWith("/feedback/a-9/handled", { method: "POST" });
  });

  it("says what will come before anybody has answered, and when it cannot be read", async () => {
    show("CLINIC_MANAGER", { ...HOSPITAL, total: { ...FEW, answers: 0 }, clinicians: [], concerns: [] });
    expect(await screen.findByText("Nobody has answered yet")).toBeInTheDocument();
    show("CLINIC_MANAGER", new Error("no"));
    expect(await screen.findByText("This could not be read")).toBeInTheDocument();
  });
});
