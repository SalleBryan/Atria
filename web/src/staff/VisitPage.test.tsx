import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes } from "react-router-dom";

import { ApiError, type Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { clock } from "../patient/data";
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

const DESK = {
  personId: "p-desk",
  givenName: "Nadine",
  familyName: "Fotso",
  tenantId: "t-1",
  roles: ["RECEPTIONIST"],
  patientProfileId: null,
  staffId: "s-desk",
  clinicId: "c-akwa",
} as unknown as Me;

const ADMIN = { ...DESK, roles: ["TENANT_ADMIN"], staffId: "s-admin", clinicId: null } as Me;

const VISIT = {
  appointmentId: "a-1",
  reference: "APT-4194",
  clinicId: "c-akwa",
  patientProfileId: "pp-ama",
  appointmentTypeId: "at-follow",
  clinicianProfileId: "s-mbarga",
  startAt: at(72),
  endAt: at(72.5),
  state: "BOOKED",
  channel: "WALK_IN",
  bookedByRole: "RECEPTIONIST",
  createdAt: at(-24),
  version: 1,
};

function respond(visit: Record<string, unknown> | Error = VISIT) {
  api.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
    if (path === "/clinicians") {
      return {
        clinicians: [
          { clinicianProfileId: "s-mbarga", clinicId: "c-akwa", givenName: "Esther", familyName: "Mbarga", specialty: "Paediatrics" },
        ],
      };
    }
    if (path === "/clinics") return { clinics: [{ clinicId: "c-akwa", name: "Medical Outpatient Unit" }] };
    if (path === "/appointment-types")
      return { appointmentTypes: [{ appointmentTypeId: "at-follow", name: "Follow-up consultation", cancellationWindowMinutes: 1440 }] };
    if (path.startsWith("/clinics/c-akwa/day"))
      return { appointments: [VISIT], patients: { "pp-ama": { givenName: "Ama", familyName: "Darko" } } };
    if (path === "/appointments/a-1" && init?.method === "DELETE")
      return { ...VISIT, state: "CLINIC_CANCELLED", outcome: "CLINIC_CANCELLED" };
    if (path === "/appointments/a-1") {
      if (visit instanceof Error) throw visit;
      return visit;
    }
    throw new Error(`unexpected ${path}`);
  });
}

function renderVisit(path: string | { pathname: string; state: unknown } = "/console/visits/a-1", me: Me = DESK) {
  const session = { state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
  return render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>{staffRoutes}</Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
}

describe("One visit, from the desk", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fr_vis_02: names the patient from the day the visit sits on", async () => {
    respond();
    renderVisit();
    // Two fetches in turn (the visit, then its day), so this waits longer than the default.
    expect(await screen.findByRole("heading", { name: "Ama Darko", level: 1 }, { timeout: 5000 })).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith(`/clinics/c-akwa/day?date=${clock.isoDate(VISIT.startAt)}`);
    const page = screen.getByRole("main");
    expect(page).toHaveTextContent(`${clock.time(VISIT.startAt)} to ${clock.time(VISIT.endAt)}`);
    expect(page).toHaveTextContent("VisitFollow-up consultation, 30 minutes");
    // Days ahead, nothing is due, so nothing is the strong card.
    expect(screen.queryByRole("region", { name: "What is due now" })).not.toBeInTheDocument();
  });

  it("states what the record holds, and no more", async () => {
    respond();
    renderVisit();
    await screen.findByRole("heading", { name: "Ama Darko" });
    const facts = screen.getByRole("main");
    expect(facts).toHaveTextContent("APT-4194");
    expect(facts).toHaveTextContent("Booked byA receptionist, at the desk");
    expect(facts).toHaveTextContent("Medical Outpatient Unit");
    expect(facts).toHaveTextContent("Dr Esther Mbarga");
    expect(facts).not.toHaveTextContent(/fee|room|notes/i);
    expect(screen.getByRole("heading", { name: "Activity" })).toBeInTheDocument();
  });

  it("fr_stf_14: reads back how to reach the patient and what the referral said", async () => {
    respond({
      ...VISIT,
      patientPhone: "+237600000001",
      callbackPhone: "+237600000002",
      patientHasEmail: false,
      referral: { referringFacility: "A district clinic", referringClinicianName: "Dr Abena" },
    });
    renderVisit();
    expect(await screen.findByRole("link", { name: "Call +237600000002" })).toHaveAttribute("href", "tel:+237600000002");
    expect(screen.getByRole("link", { name: "Call +237600000001" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("Referred byDr Abena, A district clinic");
  });

  it("never calls a procedure confirmed before its patient says so", async () => {
    respond();
    const base = api.getMockImplementation() as (path: string) => Promise<unknown>;
    api.mockImplementation(async (path: string) =>
      path === "/appointment-types"
        ? { appointmentTypes: [{ appointmentTypeId: "at-follow", name: "Endoscopy", serviceLine: "PROCEDURE" }] }
        : base(path),
    );
    renderVisit();
    expect(await screen.findByText("Not confirmed yet", { selector: "[role=status]" })).toBeInTheDocument();
  });

  it("offers no move for a place in the queue", async () => {
    respond({ ...VISIT, sessionId: "se-1", position: 3 });
    renderVisit();
    expect(await screen.findByRole("button", { name: "Cancel visit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Move visit" })).not.toBeInTheDocument();
  });

  it("fr_vis_03: cancels from the page, and the page shows it", async () => {
    respond();
    renderVisit();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Cancel visit" }));
    const dialog = screen.getByRole("dialog", { name: "Cancel this visit?" });
    await user.click(within(dialog).getByRole("radio", { name: "Unit closure" }));
    respond({ ...VISIT, state: "CLINIC_CANCELLED" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(await screen.findByText(/APT-4194 cancelled/)).toBeInTheDocument();
    expect(await screen.findByText("Cancelled by the hospital", { selector: "[role=status]" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel visit" })).not.toBeInTheDocument();
  });

  it("says plainly when the visit is not the caller's to see", async () => {
    respond(new ApiError(403, "not permitted"));
    renderVisit();
    expect(await screen.findByText("This visit is not on a list you can see")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Back to the day" })[0]).toHaveAttribute("href", "/console");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("offers to try again when the visit could not be read", async () => {
    respond(new Error("offline"));
    renderVisit();
    expect(await screen.findByText("The visit could not be loaded")).toBeInTheDocument();
    respond();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Ama Darko" })).toBeInTheDocument();
  });

  it("goes back to the week it was opened from", async () => {
    respond();
    renderVisit({ pathname: "/console/visits/a-1", state: { from: "/console/week?clinic=c-akwa" } });
    expect(await screen.findByRole("link", { name: "Back to the week" })).toHaveAttribute("href", "/console/week?clinic=c-akwa");
  });

  it("an administrator reads the visit, changes nothing and never asks for the patient's answers", async () => {
    respond();
    const base = api.getMockImplementation() as (path: string) => Promise<unknown>;
    api.mockImplementation(async (path: string) =>
      path === "/appointment-types"
        ? { appointmentTypes: [{ appointmentTypeId: "at-follow", name: "Follow-up consultation", intakeFormId: "f-1" }] }
        : base(path),
    );
    renderVisit("/console/visits/a-1", ADMIN);
    await screen.findByRole("heading", { name: "Ama Darko" });
    expect(within(screen.getByRole("main")).queryByRole("button")).not.toBeInTheDocument();
    expect(await screen.findByText("The patient's answers are read only by them and their clinician.")).toBeInTheDocument();
    expect(api).not.toHaveBeenCalledWith(expect.stringContaining("care-context"));
    expect(screen.getByRole("link", { name: /See their week/ })).toHaveAttribute("href", expect.stringContaining("clinic=c-akwa"));
  });

  it("holds details and activity in tabs on a phone", async () => {
    vi.stubGlobal("innerWidth", 390);
    respond();
    renderVisit();
    expect(await screen.findByText("A receptionist, at the desk")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Activity" }));
    expect(screen.queryByText("A receptionist, at the desk")).not.toBeInTheDocument();
    expect(screen.getByText("SMS reminder")).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});

describe("What the desk can do to a visit (wave 2)", () => {
  // Mid-morning, so "half an hour from now" is still today however late the suite runs.
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-28T09:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  function respondWith(visit: Record<string, unknown>) {
    respond(visit);
    const base = api.getMockImplementation() as (path: string, init?: { method?: string; json?: unknown }) => Promise<unknown>;
    api.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
      const action = path.match(/^\/appointments\/a-1\/(\w[\w-]*)$/);
      if (action && init?.method === "POST") return { ...visit, state: action[1] === "arrive" ? "ARRIVED" : "NO_SHOW" };
      return base(path, init);
    });
  }

  it("fr_stf_04: records arrival on the visit's own day", async () => {
    respondWith({ ...VISIT, startAt: at(0.5), endAt: at(1) });
    renderVisit();
    await userEvent.click(await screen.findByRole("button", { name: "Record arrival" }));
    expect(api).toHaveBeenCalledWith("/appointments/a-1/arrive", { method: "POST" });
    expect(await screen.findByText(/Arrival recorded/)).toBeInTheDocument();
  });

  it("offers no arrival for a visit on another day", async () => {
    respondWith(VISIT);
    renderVisit();
    await screen.findByRole("button", { name: "Move visit" });
    expect(screen.queryByRole("button", { name: "Record arrival" })).not.toBeInTheDocument();
  });

  it("fr_stf_05: asks, rather than assumes, once the grace has passed", async () => {
    respondWith({ ...VISIT, startAt: at(-2), endAt: at(-1.5) });
    renderVisit();
    expect(await screen.findByText("Did they come?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Did not come" }));
    expect(api).toHaveBeenCalledWith("/appointments/a-1/no-show", { method: "POST" });
  });

  /** The same visit, with what has become of its fee. */
  function withFee(visit: Record<string, unknown>, ...answers: Record<string, unknown>[]) {
    respondWith(visit);
    const base = api.getMockImplementation() as (path: string, init?: { method?: string }) => Promise<unknown>;
    let read = 0;
    api.mockImplementation(async (path: string, init?: { method?: string }) =>
      path === "/appointments/a-1/payment"
        ? {
            appointmentId: "a-1",
            amount: 1500,
            currency: "XAF",
            paid: false,
            status: "NONE",
            ...answers[Math.min(read++, answers.length - 1)],
          }
        : base(path, init),
    );
  }
  const here = () => ({ ...VISIT, state: "ARRIVED", startAt: at(0.5), endAt: at(1) });

  it("fr_msr_08: a fee owed by somebody who is here is what the desk does next", async () => {
    withFee(here(), {}, {}, { paid: true, status: "SUCCESSFUL" });
    renderVisit();
    const due = await screen.findByRole("region", { name: "What is due now" });
    expect(due).toHaveTextContent("1,500 XAF");
    expect(screen.queryByText("Fee payment")).not.toBeInTheDocument();
    await userEvent.click(within(due).getByRole("button", { name: "Check the payment again" }));
    expect(await within(due).findByText(/Checked at/)).toBeInTheDocument();
    await userEvent.click(within(due).getByRole("button", { name: "Check the payment again" }));
    expect((await screen.findAllByText(/Paid in full, 1,500 XAF/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("region", { name: "What is due now" })).not.toBeInTheDocument();
  });

  it("says a payment could not be checked, and keeps what is owed", async () => {
    withFee(here(), {});
    const base = api.getMockImplementation() as (path: string, init?: { method?: string }) => Promise<unknown>;
    let first = true;
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith("/payment") && !first) throw new Error("offline");
      if (path.endsWith("/payment")) first = false;
      return base(path, init);
    });
    renderVisit();
    const due = await screen.findByRole("region", { name: "What is due now" });
    await userEvent.click(within(due).getByRole("button", { name: "Check the payment again" }));
    expect(await within(due).findByRole("alert")).toHaveTextContent("could not check the payment");
    expect(due).toHaveTextContent("1,500 XAF");
  });

  it("asks for the arrival first, and says what is to pay with it", async () => {
    withFee({ ...VISIT, startAt: at(0.5), endAt: at(1) }, {});
    renderVisit();
    const due = await screen.findByRole("region", { name: "What is due now" });
    expect(within(due).getByRole("button")).toHaveTextContent("Record arrival");
    expect(await within(due).findByText("1,500 XAF to pay at the desk.")).toBeInTheDocument();
  });

  it("a doctor starts the visit; the fee is only one of its facts", async () => {
    withFee(here(), {});
    renderVisit(undefined, { ...DESK, roles: ["CLINICIAN"], staffId: "s-mbarga" } as Me);
    const due = await screen.findByRole("region", { name: "What is due now" });
    expect(within(due).getByRole("button")).toHaveTextContent("Start consultation");
    expect(due).not.toHaveTextContent("XAF");
    expect(await screen.findByText("Not paid, 1,500 XAF owed")).toBeInTheDocument();
  });

  /** The desk's own payment service: what it is sent, and what it then says. */
  function withCash(first: Record<string, unknown>, answer: (path: string) => Record<string, unknown>) {
    withFee(here(), first);
    const base = api.getMockImplementation() as (path: string, init?: { method?: string }) => Promise<unknown>;
    let now = first;
    const sent: { path: string; json: Record<string, unknown> }[] = [];
    api.mockImplementation(async (path: string, init?: { method?: string; json?: Record<string, unknown> }) => {
      const whole = { appointmentId: "a-1", amount: 1500, currency: "XAF", paid: false, status: "NONE" };
      if (path === "/appointments/a-1/payment") return { ...whole, ...now };
      if (!path.startsWith("/appointments/a-1/payment/cash")) return base(path, init);
      sent.push({ path, json: init?.json ?? {} });
      now = answer(path);
      return { ...whole, ...now };
    });
    return sent;
  }
  const inCash = () => ({ paid: true, status: "SUCCESSFUL", method: "CASH", takenAt: at(0), takenBy: "Nadine Fotso" });

  it("records cash after it is counted, with no amount to type", async () => {
    const sent = withCash({}, inCash);
    renderVisit();
    const due = await screen.findByRole("region", { name: "What is due now" });
    await userEvent.click(within(due).getByRole("button", { name: "Paid in cash" }));
    const sheet = within(await screen.findByRole("dialog"));
    expect(sheet.getByText("1,500 XAF in cash?")).toBeInTheDocument();
    expect(sheet.queryByRole("textbox")).not.toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Paid in cash" }));
    expect(await screen.findByText(/1,500 XAF paid in cash, taken by Nadine Fotso at/)).toBeInTheDocument();
    expect(sent).toHaveLength(1);
    expect(Object.keys(sent[0]?.json ?? {})).toEqual(["attemptId"]);
    expect(screen.queryByRole("region", { name: "What is due now" })).not.toBeInTheDocument();
  });

  it("takes back cash recorded by mistake today, with a reason", async () => {
    const sent = withCash(inCash(), () => ({ paid: false, status: "UNDONE", method: "CASH" }));
    renderVisit();
    await userEvent.click(await screen.findByRole("button", { name: "Undo cash payment" }));
    const sheet = within(await screen.findByRole("dialog"));
    await userEvent.click(sheet.getByRole("button", { name: "Undo cash payment" }));
    expect(sent).toEqual([]);
    await userEvent.type(sheet.getByRole("textbox"), "Wrong patient");
    await userEvent.click(sheet.getByRole("button", { name: "Undo cash payment" }));
    expect(await screen.findByRole("region", { name: "What is due now" })).toHaveTextContent("1,500 XAF");
    expect(sent).toEqual([{ path: "/appointments/a-1/payment/cash/undo", json: { reason: "Wrong patient" } }]);
  });

  it("yesterday's cash has been counted, and is not taken back here", async () => {
    withCash({ ...inCash(), takenAt: at(-30) }, inCash);
    renderVisit();
    expect(await screen.findByText(/paid in cash, taken by/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo cash payment" })).not.toBeInTheDocument();
  });

  it("a prompt still on the phone is asked about before cash is taken", async () => {
    withCash({ status: "PENDING", payerPhone: "6.. ... 412" }, inCash);
    renderVisit();
    const due = await screen.findByRole("region", { name: "What is due now" });
    expect(within(due).queryByRole("button", { name: "Paid in cash" })).not.toBeInTheDocument();
  });

  it("only the receptionist takes cash", async () => {
    withCash({}, inCash);
    renderVisit(undefined, { ...DESK, roles: ["CLINIC_MANAGER"], staffId: "s-man" } as Me);
    await screen.findByText(/1,500 XAF/);
    expect(screen.queryByRole("button", { name: "Paid in cash" })).not.toBeInTheDocument();
  });

  it("offers a new time first when the hospital took the old one away", async () => {
    respondWith({ ...VISIT, state: "DISRUPTED" });
    renderVisit();
    const due = await screen.findByRole("region", { name: "What is due now" });
    expect(within(due).getByRole("button", { name: "Move visit" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Move visit" })).toHaveLength(1);
  });

  it("keeps what puts a record right last, under its own heading", async () => {
    withFee(here(), {});
    renderVisit();
    const right = await screen.findByRole("region", { name: "Put something right" });
    expect(within(right).getAllByRole("button")).toHaveLength(2);
    expect(within(screen.getByRole("region", { name: "What is due now" })).queryByRole("button", { name: "Undo arrival" })).toBeNull();
  });

  it("the desk does not open a consultation", async () => {
    respondWith({ ...VISIT, state: "ARRIVED", startAt: at(0.5), endAt: at(1) });
    renderVisit();
    await screen.findAllByText(/APT-4194/);
    expect(screen.queryByRole("button", { name: "Start consultation" })).not.toBeInTheDocument();
  });

  it("adr_0033: takes back a wrong arrival, but only with a reason", async () => {
    respondWith({ ...VISIT, state: "ARRIVED", startAt: at(0.5), endAt: at(1) });
    renderVisit();
    await userEvent.click(await screen.findByRole("button", { name: "Undo arrival" }));
    const sheet = within(await screen.findByRole("dialog"));
    await userEvent.click(sheet.getByRole("button", { name: "Undo arrival" }));
    expect(sheet.getByRole("alert")).toHaveTextContent("Say why");
    expect(api).not.toHaveBeenCalledWith("/appointments/a-1/undo", expect.anything());
    await userEvent.type(sheet.getByLabelText("Reason"), "Wrong patient");
    await userEvent.click(sheet.getByRole("button", { name: "Undo arrival" }));
    expect(api).toHaveBeenCalledWith("/appointments/a-1/undo", { method: "POST", json: { reason: "Wrong patient" } });
    expect(await screen.findByText("The arrival of Ama Darko is taken back.")).toBeInTheDocument();
  });

  it("adr_0033: a missed visit is taken back on its own day only", async () => {
    respondWith({ ...VISIT, state: "NO_SHOW", startAt: at(-2), endAt: at(-1.5) });
    const { unmount } = renderVisit();
    expect(await screen.findByRole("button", { name: "Undo missed visit" })).toBeInTheDocument();
    unmount();
    respondWith({ ...VISIT, state: "NO_SHOW", startAt: at(-26), endAt: at(-25.5) });
    renderVisit();
    await screen.findByRole("heading", { name: "Ama Darko" });
    expect(screen.queryByRole("button", { name: "Undo missed visit" })).not.toBeInTheDocument();
  });

  it("adr_0033: closes the visit of a patient who left, and says so when it is refused", async () => {
    respondWith({ ...VISIT, state: "ARRIVED", startAt: at(0.5), endAt: at(1) });
    const base = api.getMockImplementation() as (path: string, init?: { method?: string }) => Promise<unknown>;
    let refuse = true;
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith("/left") && refuse) throw new ApiError(409, "no", { rule: "NOT_HERE" });
      return base(path, init);
    });
    renderVisit();
    await userEvent.click(await screen.findByRole("button", { name: "Left unseen" }));
    const sheet = within(await screen.findByRole("dialog"));
    expect(sheet.getByText(/full refund recorded/)).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Record that they left" }));
    expect(await sheet.findByText(/not recorded as here/)).toBeInTheDocument();
    refuse = false;
    await userEvent.click(sheet.getByRole("button", { name: "Record that they left" }));
    expect(await screen.findByText(/recorded as having left before being seen/)).toBeInTheDocument();
  });

  it("adr_0033: once called in, only their own doctor or the manager says they left", async () => {
    const inside = { ...VISIT, state: "IN_CONSULTATION", startAt: at(-0.1), endAt: at(0.4) };
    respondWith(inside);
    const { unmount } = renderVisit();
    await screen.findByRole("heading", { name: "Ama Darko" });
    expect(screen.queryByRole("button", { name: "Left unseen" })).not.toBeInTheDocument();
    unmount();
    renderVisit(undefined, { ...DESK, roles: ["CLINIC_MANAGER"], staffId: "s-mgr" } as Me);
    expect(await screen.findByRole("button", { name: "Left unseen" })).toBeInTheDocument();
  });

  it("adr_0033: says how the visit ended, not only that the patient cancelled", async () => {
    respondWith({ ...VISIT, state: "PATIENT_CANCELLED", outcome: "LEFT_UNSEEN", startAt: at(-2), endAt: at(-1.5) });
    renderVisit();
    expect((await screen.findAllByText("Left unseen")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Cancelled by patient")).not.toBeInTheDocument();
  });
});
