import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes } from "react-router-dom";

import { ApiError, type Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { hospitalNeeds } from "./hospitalView";
import { staffRoutes } from "./routes";
import { needsOf } from "./unitView";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  apiAll: (path: string) => api(path),
}));

const DESK = {
  personId: "p-desk",
  givenName: "Mireille",
  familyName: "Ekane",
  tenantId: "t-1",
  roles: ["RECEPTIONIST"],
  patientProfileId: null,
  staffId: "s-desk",
  clinicId: "u-med",
} as unknown as Me;
const ADMIN = { ...DESK, roles: ["TENANT_ADMIN"], clinicId: null } as unknown as Me;
const DOCTOR = { ...DESK, roles: ["CLINICIAN"], clinicianProfileId: "cp-1" } as unknown as Me;

const payment = (over: Record<string, unknown> = {}) => ({
  paymentId: "pay-1",
  reason: "UNANSWERED",
  since: "2026-12-25T10:00:00Z",
  startedAt: "2026-12-24T09:00:00Z",
  amountMinor: 5000,
  currency: "XAF",
  payerPhone: "6.. ... 412",
  transId: null,
  visit: {
    appointmentId: "a-1",
    reference: "APT-1",
    startAt: "2026-12-29T08:00:00Z",
    state: "BOOKED",
    clinicId: "u-med",
    patientProfileId: "pp-1",
  },
  patient: { givenName: "Amina", familyName: "Ngo" },
  ...over,
});
const TWICE = payment({ paymentId: "pay-2", reason: "PAID_AGAIN", patient: { givenName: "Brice", familyName: "Tagne" } });

const taken = (over: Record<string, unknown> = {}) => ({
  paymentId: "t-1",
  method: "CASH",
  standing: "TAKEN",
  amountMinor: 5000,
  currency: "XAF",
  takenAt: "2026-12-26T09:05:00Z",
  takenBy: "Mireille Ekane",
  payerPhone: null,
  undoneAt: null,
  undoneBy: null,
  undoneReason: null,
  visit: { appointmentId: "a-1", reference: "APT-1", startAt: "2026-12-26T10:00:00Z", clinicId: "u-med", patientProfileId: "pp-1" },
  patient: { givenName: "Amina", familyName: "Ngo" },
  ...over,
});
/** Cash, mobile money, and cash recorded by mistake, which is in no total. */
const DAY = {
  payments: [
    taken(),
    taken({
      paymentId: "t-2",
      method: "MOBILE_MONEY",
      amountMinor: 2000,
      takenBy: null,
      payerPhone: "6.. ... 412",
      patient: { givenName: "Brice", familyName: "Tagne" },
    }),
    taken({
      paymentId: "t-3",
      standing: "UNDONE",
      undoneAt: "2026-12-26T09:20:00Z",
      undoneBy: "Mireille Ekane",
      undoneReason: "Wrong patient",
      patient: { givenName: "Chantal", familyName: "Fon" },
    }),
  ],
  totals: [
    { method: "CASH", currency: "XAF", count: 1, amountMinor: 5000 },
    { method: "MOBILE_MONEY", currency: "XAF", count: 1, amountMinor: 2000 },
  ],
};
let day: { payments: unknown[]; totals: unknown[] };
const takings = (path: string) => {
  const asked = new URLSearchParams(path.split("?")[1]);
  return { from: asked.get("from"), to: asked.get("to"), clinicId: asked.get("clinic"), ...day };
};

function serve(payments: unknown[], on: (path: string, body?: unknown) => unknown = () => ({})) {
  api.mockImplementation(async (path: string, options?: { json?: unknown }) => {
    if (path === "/payments") return { payments };
    if (path.startsWith("/payments/taken")) return takings(path);
    if (path.startsWith("/payments/")) return on(path, options?.json);
    if (path === "/clinics") return { clinics: [{ clinicId: "u-med", name: "Medical Unit" }] };
    if (path === "/clinicians") return { clinicians: [] };
    if (path === "/appointment-types") return { appointmentTypes: [] };
    return { appointments: [], patients: {} };
  });
}

const open = (me = DESK, at = "/console/payments") => {
  const session = { state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
  return render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>{staffRoutes}</Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
};
const card = async (name: string) => (await screen.findByText(name)).closest("li") as HTMLElement;

beforeEach(() => {
  api.mockReset();
  day = { payments: [], totals: [] };
});

test("each payment says who, how much and why it is here", async () => {
  serve([payment(), TWICE]);
  open();
  const one = within(await card("Amina Ngo"));
  expect(one.getByText("5,000 XAF")).toBeInTheDocument();
  expect(one.getByText("No answer")).toBeInTheDocument();
  expect(one.getByText("From 6.. ... 412")).toBeInTheDocument();
  const two = within(await card("Brice Tagne"));
  expect(two.getByText("Paid twice")).toBeInTheDocument();
  // Its answer is known: there is nothing to ask the service again.
  expect(two.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();
  expect(screen.getByText("2 payments to look into")).toBeInTheDocument();
});

test("asking again takes a paid one off the list", async () => {
  serve([payment()], () => ({ paymentId: "pay-1", status: "SUCCESSFUL", paid: true, listed: false }));
  open();
  await userEvent.click(within(await card("Amina Ngo")).getByRole("button", { name: "Check again" }));
  expect(await screen.findByText("Amina Ngo paid 5,000 XAF. The visit is marked paid.")).toBeInTheDocument();
  expect(screen.getByText("Every payment is settled")).toBeInTheDocument();
});

test("asked in vain it stays, and says so", async () => {
  serve([payment()], () => ({ paymentId: "pay-1", status: "PENDING", paid: false, listed: true }));
  open();
  await userEvent.click(within(await card("Amina Ngo")).getByRole("button", { name: "Check again" }));
  expect(await screen.findByText("Still no answer. It stays here.")).toBeInTheDocument();
  expect(screen.getByText("Amina Ngo")).toBeInTheDocument();
});

test("a service that is down is said, and nothing leaves the list", async () => {
  serve([payment()], () => {
    throw new ApiError(502, "fapshi_error", "no");
  });
  open();
  await userEvent.click(within(await card("Amina Ngo")).getByRole("button", { name: "Check again" }));
  expect(await screen.findByText(/did not answer/)).toBeInTheDocument();
  expect(screen.getByText("Amina Ngo")).toBeInTheDocument();
});

test("closing one takes a few words, which are sent", async () => {
  const sent: unknown[] = [];
  serve([payment()], (path, body) => {
    sent.push([path, body]);
    return { paymentId: "pay-1", status: "PENDING", paid: false, listed: false };
  });
  open();
  await userEvent.click(within(await card("Amina Ngo")).getByRole("button", { name: "More for Amina Ngo" }));
  const more = within(await screen.findByRole("menu", { name: "More for Amina Ngo" }));
  expect(more.getByRole("menuitem", { name: /^Open the visit/ })).toBeInTheDocument();
  await userEvent.click(more.getByRole("menuitem", { name: "No money taken" }));
  const sheet = within(await screen.findByRole("dialog"));
  expect(sheet.getByText("Amina Ngo can then pay the 5,000 XAF again. The visit stays unpaid.")).toBeInTheDocument();
  await userEvent.click(sheet.getByRole("button", { name: "Close it" }));
  expect(sent).toEqual([]);
  await userEvent.type(sheet.getByLabelText("What you found"), "Not on the statement");
  await userEvent.click(sheet.getByRole("button", { name: "Close it" }));
  expect(await screen.findByText("Closed. Amina Ngo can pay again.")).toBeInTheDocument();
  expect(sent).toEqual([["/payments/pay-1/close", { note: "Not on the statement" }]]);
});

test("with none left it says what would appear here", async () => {
  serve([]);
  open(DESK, "/console/payments?view=open");
  expect(await screen.findByText("Every payment is settled")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("link", { name: "See what was taken" }));
  expect(await screen.findByText("No payments taken")).toBeInTheDocument();
});

test("with nothing to look into, the page opens on what was taken", async () => {
  serve([]);
  day = DAY;
  open();
  const cash = within(await card("Amina Ngo"));
  expect(cash.getByText("5,000 XAF")).toBeInTheDocument();
  expect(cash.getByText(/^Taken by Mireille Ekane, /)).toBeInTheDocument();
  expect(within(await card("Brice Tagne")).getByText("From 6.. ... 412")).toBeInTheDocument();
  const mistake = within(await card("Chantal Fon"));
  expect(mistake.getByText("Recorded by mistake")).toBeInTheDocument();
  expect(mistake.getByText(/^Taken back by Mireille Ekane at .*: Wrong patient$/)).toBeInTheDocument();
});

test("the totals keep cash and mobile money apart, and add them up", async () => {
  serve([]);
  day = DAY;
  open();
  const sums = within(await screen.findByRole("region", { name: "Money taken" }));
  const line = (way: string) => sums.getByText(way).closest("div");
  expect(line("Cash")).toHaveTextContent("5,000 XAF1 payment");
  expect(line("Mobile money")).toHaveTextContent("2,000 XAF1 payment");
  expect(line("Together")).toHaveTextContent("7,000 XAF2 payments");
});

test("the day before, and the seven days to it, are asked for", async () => {
  serve([]);
  open(DESK, "/console/payments?view=taken&day=2026-12-01");
  await vi.waitFor(() => expect(api).toHaveBeenCalledWith("/payments/taken?from=2026-12-01&to=2026-12-01"));
  await userEvent.click(await screen.findByRole("button", { name: "The day before" }));
  await vi.waitFor(() => expect(api).toHaveBeenCalledWith("/payments/taken?from=2026-11-30&to=2026-11-30"));
});

test("a week, and one unit, come from the address", async () => {
  serve([]);
  open(ADMIN, "/console/payments?view=taken&day=2026-12-07&span=7&unit=u-med");
  await vi.waitFor(() => expect(api).toHaveBeenCalledWith("/payments/taken?from=2026-12-01&to=2026-12-07&clinic=u-med"));
});

test("an administrator sees which unit each one is in", async () => {
  serve([payment()]);
  open(ADMIN);
  expect(within(await card("Amina Ngo")).getByText("Medical Unit")).toBeInTheDocument();
});

test("the desk's first page points to them, and only while there are some", async () => {
  serve([payment()]);
  const { unmount } = open(DESK, "/console");
  expect(await screen.findByRole("link", { name: "1 payment to settle" })).toHaveAttribute("href", "/console/payments");
  unmount();
  serve([]);
  open(DESK, "/console");
  await vi.waitFor(() => expect(api).toHaveBeenCalledWith("/payments"));
  expect(screen.queryByRole("link", { name: /to settle/ })).not.toBeInTheDocument();
});

test("a doctor is never asked to look into money", async () => {
  serve([payment()]);
  open(DOCTOR);
  await vi.waitFor(() => expect(api).toHaveBeenCalled());
  expect(api).not.toHaveBeenCalledWith("/payments");
});

test("they are among what needs a manager and an administrator", () => {
  expect(needsOf([], [], 0, Date.now(), 2)).toEqual([{ id: "payments", count: 2 }]);
  expect(hospitalNeeds({ capacity: null, unreached: null, directory: null, awaiting: 0, payments: 1 })).toEqual([
    { id: "payments", count: 1 },
  ]);
  expect(needsOf([], [], 0)).toEqual([]);
});
