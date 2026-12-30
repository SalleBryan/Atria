import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { staffRoutes } from "./routes";
import { plainReason, reasonOf } from "../utils/messageReason";
import { countsOf, kindsOf, type LoggedMessage, totalsOf, usageBy, verdictOf } from "./messageView";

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
const DOCTOR = { ...DESK, roles: ["CLINICIAN"] } as unknown as Me;

const message = (over: Record<string, unknown>) => ({
  messageLogId: "ml-1",
  appointmentId: "a-1",
  kind: "APPOINTMENT_REMINDER",
  channel: "SMS",
  recipient: "+237600000101",
  deliveryState: "DELIVERED",
  feedback: null,
  failureReason: null,
  settledAt: "2026-09-27T08:00:00Z",
  person: { name: "Amina Ngo", phoneE164: "+237600000101" },
  visit: { startAt: "2026-09-28T08:00:00Z", state: "BOOKED", patientProfileId: "pp-1" },
  ...over,
});

const LOG = {
  clinicId: "u-med",
  clinicName: "Medical Unit",
  day: "2026-09-27",
  counts: { FAILED: 1, DELIVERED: 1 },
  messages: [
    message({
      messageLogId: "ml-2",
      appointmentId: "a-2",
      deliveryState: "FAILED",
      failureReason: "Phone is unreachable",
      person: { name: "Brice Tagne", phoneE164: "+237600000102" },
    }),
    message({}),
  ],
};

const FIGURES = {
  email: { attempted: 4, delivered: 3, failed: 1, bounced: 1, complained: 0, deliveryRate: 0.75, bounceRate: 0.25, complaintRate: 0 },
  sms: { attempted: 10, delivered: 9, failed: 1, deliveryRate: 0.9, spendUsd: "0.3220" },
};
const DELIVERY = {
  from: "2026-09-14",
  to: "2026-09-27",
  senders: [{ identity: "notices@atria.invalid", type: "EMAIL_ADDRESS", verified: true, sendingEnabled: true, sandbox: true }],
  sms: { sandbox: true },
  totals: FIGURES,
  days: [{ day: "2026-09-27", ...FIGURES }],
};

const USAGE = {
  month: "2026-09",
  from: "2026-09-01",
  to: "2026-09-27",
  messages: 7,
  lines: [
    { clinicId: "u-med", kind: "APPOINTMENT_REMINDER", channel: "SMS", state: "SENT", count: 5 },
    { clinicId: "u-med", kind: "BOOKING_CONFIRMATION", channel: "EMAIL", state: "FAILED", count: 2 },
  ],
  byKind: { APPOINTMENT_REMINDER: 5, BOOKING_CONFIRMATION: 2 },
  byChannel: { EMAIL: 2, SMS: 5 },
  byState: { FAILED: 2, SENT: 5 },
};

const asked: string[] = [];
/** An answer other than the usual one, by the start of its address. */
let instead: Record<string, unknown> = {};
const saved = vi.hoisted(() => vi.fn());
vi.mock("../utils/usageExport", () => ({ exportUsage: saved.mockResolvedValue(undefined) }));

function respond() {
  asked.length = 0;
  instead = {};
  api.mockImplementation(async (path: string) => {
    asked.push(path);
    const other = Object.keys(instead).find((start) => path.startsWith(start));
    if (other) {
      if (instead[other] instanceof Error) throw instead[other];
      return instead[other];
    }
    if (path === "/clinicians") return { clinicians: [] };
    if (path === "/clinics") return { clinics: [{ clinicId: "u-med", name: "Medical Unit" }] };
    if (path === "/appointment-types") return { appointmentTypes: [] };
    if (path.startsWith("/clinics/u-med/day")) return { appointments: [], patients: {} };
    if (path.startsWith("/clinics/u-med/messages") || path.startsWith("/messages?")) return LOG;
    if (path.startsWith("/messages/delivery")) return DELIVERY;
    if (path.startsWith("/messages/usage")) return USAGE;
    throw new Error(`unexpected ${path}`);
  });
}

function renderAt(me: Me, at = "/console/messages") {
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
}

/** The choices of what is shown: one line of words, on a phone and on a tablet. */
const choices = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole("button", { name: /Change what is shown$/ }));
  return within(await screen.findByRole("dialog", { name: "What to show" }));
};
const cards = async () => within(await screen.findByRole("list", { name: "Messages sent" })).findAllByRole("listitem");

describe("Messages", () => {
  beforeEach(respond);

  it("lists failures first with the number to phone (FR-MSG-05)", async () => {
    renderAt(DESK);
    const [first, second] = await cards();
    expect(within(first!).getByText("Brice Tagne")).toBeInTheDocument();
    expect(within(first!).getByText("Failed")).toBeInTheDocument();
    expect(within(first!).getByText("The network did not deliver it. The phone may be off or out of reach.")).toBeInTheDocument();
    // The provider's own words are a press away, and never a native tooltip.
    expect(within(first!).getByText("The service said: Phone is unreachable")).toBeInTheDocument();
    expect(document.querySelector(".log-message [title]")).toBeNull();
    expect(within(first!).getByRole("link", { name: "Call Brice Tagne on +237600000102" })).toHaveAttribute("href", "tel:+237600000102");
    expect(within(second!).queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("1 of 2 messages did not arrive")).toBeInTheDocument();
    expect(asked.some((p) => p.startsWith("/clinics/u-med/messages?day="))).toBe(true);
  });

  it("keeps the visit and the number of one that arrived behind its dots", async () => {
    renderAt(DESK);
    const user = userEvent.setup();
    const [, second] = await cards();
    await user.click(within(second!).getByRole("button", { name: "More about the message to Amina Ngo" }));
    expect(screen.getByRole("menuitem", { name: "Call +237600000101" })).toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: /^Visit Mon 28 Sep/ }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Messages" })).not.toBeInTheDocument());
  });

  it("says a day in one line, whatever became of it", async () => {
    instead["/clinics/u-med/messages"] = { ...LOG, messages: [message({})] };
    renderAt(DESK);
    expect(await screen.findByText("Every message arrived")).toBeInTheDocument();
    expect(screen.queryByText(/did not arrive/)).not.toBeInTheDocument();
  });

  it("narrows to what became of them, and to one channel", async () => {
    const user = userEvent.setup();
    renderAt(DESK);
    await cards();
    await user.click(screen.getByRole("button", { name: /^Failed/ }));
    expect(await cards()).toHaveLength(1);
    const shown = await choices(user);
    await user.click(shown.getByRole("button", { name: /^Sent by/ }));
    await user.click(await screen.findByRole("option", { name: "Email" }));
    await user.click(shown.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("No message has failed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show them all" }));
    expect(await cards()).toHaveLength(2);
  });

  it("steps back a day and never past today", async () => {
    const user = userEvent.setup();
    renderAt(DESK);
    await cards();
    expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
    const before = asked.filter((p) => p.includes("messages?day=")).at(-1);
    await user.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => expect(asked.filter((p) => p.includes("messages?day=")).at(-1)).not.toBe(before));
    expect(screen.getByRole("button", { name: "Next day" })).toBeEnabled();
  });

  it("opens an administrator on every unit, and one of them when chosen", async () => {
    const user = userEvent.setup();
    renderAt(ADMIN);
    await cards();
    expect(asked.some((p) => p.startsWith("/messages?day="))).toBe(true);
    await user.click((await choices(user)).getByRole("button", { name: "Unit: All units" }));
    await user.click(await screen.findByRole("option", { name: "Medical Unit" }));
    await waitFor(() => expect(asked.some((p) => p.startsWith("/clinics/u-med/messages?day="))).toBe(true));
  });

  it("says what will be there on a day with nothing sent, with the day before a press away", async () => {
    instead = { "/clinics/u-med/messages": { ...LOG, messages: [] } };
    renderAt(DESK);
    expect(await screen.findByText("Nothing has gone out yet today")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See yesterday" })).toBeInTheDocument();
  });

  it("starts a new hospital at its first unit", async () => {
    instead = { "/clinics": { clinics: [] }, "/messages?": { ...LOG, messages: [] } };
    renderAt(ADMIN);
    expect(await screen.findByText("No messages yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add a unit" })).toHaveAttribute("href", "/console/settings");
  });

  it("says when the log could not be read, and asks again", async () => {
    instead = { "/clinics/u-med/messages": new Error("down") };
    renderAt(DESK);
    expect(await screen.findByText("The messages could not be loaded")).toBeInTheDocument();
    instead = {};
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await cards()).toHaveLength(2);
  });

  it("is in the desk's navigation", async () => {
    renderAt(DESK);
    expect((await screen.findAllByRole("link", { name: "Messages" })).length).toBeGreaterThan(0);
  });

  it("is not a clinician's", async () => {
    renderAt(DOCTOR);
    await screen.findAllByRole("link", { name: "Schedule" });
    expect(screen.queryByRole("link", { name: "Messages" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Messages" })).not.toBeInTheDocument();
  });

  it("gives an administrator the delivery figures (FR-MSG-06)", async () => {
    renderAt(ADMIN);
    await userEvent.setup().click(await screen.findByRole("link", { name: "Delivery" }));
    const said = await screen.findByText("2 messages failed");
    expect(screen.getByText("85.7%")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to messages" })).toHaveAttribute("href", "/console/messages");
    // The bounced email is one of the two: 1 email and 1 text failed, not 3.
    expect(said).toBeInTheDocument();
    const facts = screen.getByLabelText("Delivery in numbers");
    expect(within(facts).getByText("75%")).toBeInTheDocument();
    expect(within(facts).getByText("25%")).toBeInTheDocument();
    expect(within(facts).getByText("US$0.32")).toBeInTheDocument();
    expect(screen.getByText("notices@atria.invalid")).toBeInTheDocument();
    expect(screen.getByText("Test mode, approved numbers only")).toBeInTheDocument();
    const days = within(screen.getByRole("list", { name: "Day by day" })).getAllByRole("listitem");
    expect(within(days[0]!).getByText("9 of 10 delivered, US$0.32")).toBeInTheDocument();
  });

  it("draws no figures where nothing was sent, and says when they could not be read", async () => {
    const none = {
      attempted: 0,
      delivered: 0,
      failed: 0,
      bounced: 0,
      complained: 0,
      deliveryRate: null,
      bounceRate: null,
      complaintRate: null,
    };
    const quiet = { email: none, sms: { ...none, spendUsd: "0" } };
    instead = { "/messages/delivery": { ...DELIVERY, totals: quiet, days: [{ day: "2026-09-27", ...quiet }] } };
    renderAt(ADMIN, "/console/messages?view=delivery");
    expect(await screen.findByText("No message in this period")).toBeInTheDocument();
    expect(screen.queryByLabelText("Delivery in numbers")).not.toBeInTheDocument();
    instead = { "/messages/delivery": new Error("down") };
    await userEvent.setup().click(screen.getByRole("button", { name: /^Period/ }));
    await userEvent.setup().click(await screen.findByRole("option", { name: "Last 7 days" }));
    expect(await screen.findByText("The figures could not be loaded")).toBeInTheDocument();
  });

  it("gives an administrator the month's usage as counts, and as a file (ADR 0031)", async () => {
    const user = userEvent.setup();
    renderAt(ADMIN);
    await user.click(await screen.findByRole("link", { name: "Usage" }));
    expect(await screen.findByText("7 messages")).toBeInTheDocument();
    const kinds = screen.getByRole("region", { name: "By kind of message" });
    expect(within(kinds).getByRole("button", { name: "Reminder: Sent 5" })).toBeInTheDocument();
    expect(await within(screen.getByRole("region", { name: "By unit" })).findByText("Medical Unit")).toBeInTheDocument();
    expect(asked.some((p) => /^\/messages\/usage\?month=\d{4}-\d{2}$/.test(p))).toBe(true);
    expect(document.body.textContent).not.toMatch(/US\$|XAF/);
    await user.click(screen.getByRole("button", { name: "Download the statement" }));
    await user.click(await screen.findByRole("menuitem", { name: /^PDF/ }));
    expect(saved).toHaveBeenCalledWith(
      "pdf",
      expect.objectContaining({
        title: "Message usage",
        total: 7,
        head: ["Unit", "Message", "Sent by", "What became of it", "Messages"],
        rows: [
          ["Medical Unit", "Reminder", "Text", "Sent", 5],
          ["Medical Unit", "Booking confirmed", "Email", "Failed", 2],
        ],
      }),
    );
  });

  it("puts an administrator's figures behind one button on a phone", async () => {
    vi.stubGlobal("innerWidth", 390);
    try {
      renderAt(ADMIN);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Delivery and usage" }));
      await user.click(await screen.findByRole("menuitem", { name: "How many arrive" }));
      expect(await screen.findByRole("heading", { name: "Delivery" })).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("offers no file of a month with no messages", async () => {
    instead = { "/messages/usage": { ...USAGE, messages: 0, lines: [] } };
    renderAt(ADMIN, "/console/messages?view=usage");
    expect(await screen.findByText(/^No messages in /)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download the statement" })).not.toBeInTheDocument();
  });

  it("gives the desk only its own log, whatever the address says", async () => {
    renderAt(DESK, "/console/messages?view=delivery&clinic=u-other");
    await cards();
    expect(screen.queryByRole("link", { name: "Delivery" })).not.toBeInTheDocument();
    expect(asked.some((p) => p.startsWith("/messages/") || p.includes("u-other"))).toBe(false);
  });
});

describe("what became of messages", () => {
  const of = (...states: string[]) => states.map((deliveryState) => ({ deliveryState })) as LoggedMessage[];

  it("says all arrived only when every one is known to have", () => {
    expect(verdictOf(countsOf(of("DELIVERED", "DELIVERED")))).toBe("arrived");
    expect(verdictOf(countsOf(of("DELIVERED", "SENT")))).toBe("waiting");
    expect(verdictOf(countsOf(of("DELIVERED", "SENT", "FAILED")))).toBe("failed");
    expect(verdictOf(countsOf(of("CANCELLED")))).toBe("none");
  });

  it("adds a bounced email to nothing: it has failed already", () => {
    expect(totalsOf(FIGURES)).toEqual({ sent: 14, delivered: 12, failed: 2 });
  });

  it("sorts kinds and units by how many went out", () => {
    const kinds = kindsOf([message({}), message({ kind: "QUEUE_MOVED" }), message({ kind: "QUEUE_MOVED" })] as LoggedMessage[]);
    expect(kinds.map((k) => [k.id, k.total])).toEqual([
      ["QUEUE_MOVED", 2],
      ["APPOINTMENT_REMINDER", 1],
    ]);
    const [unit] = usageBy(USAGE.lines, "clinicId");
    expect(unit).toEqual({ id: "u-med", total: 7, counts: { SENT: 5, FAILED: 2, DELIVERED: 0, CANCELLED: 0 } });
  });
});

describe("plainReason", () => {
  it("knows which state a visit had moved to", () => {
    expect(reasonOf("the appointment is NO_SHOW", "SMS")).toEqual({ id: "moved", state: "NO_SHOW" });
    expect(reasonOf(null, "SMS")).toBeNull();
  });

  it("puts the provider's words into the desk's", () => {
    expect(plainReason(null, "SMS")).toBeNull();
    expect(plainReason("Sandboxed account unable to send to number.", "SMS")).toBe(
      "Not sent: the test system only reaches approved numbers and addresses.",
    );
    expect(plainReason("ClientError: An error occurred (AccessDeniedException) when calling the SendEmail operation", "EMAIL")).toBe(
      "The system could not send it. Tell your administrator.",
    );
    expect(plainReason("no email address at send time", "EMAIL")).toBe("No email address on file.");
    expect(plainReason("the appointment is NO_SHOW", "SMS")).toBe("Not sent: the visit was already no show.");
    expect(plainReason("rejected by SES: Bad content", "EMAIL")).toBe("The email address refused it.");
  });
});
