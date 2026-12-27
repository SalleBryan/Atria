import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { ApiError, type Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  apiAll: (path: string) => api(path),
}));

const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10);

const GP = {
  personId: "p-gp",
  givenName: "Walters",
  familyName: "Mbua",
  tenantId: "t-1",
  roles: ["CLINICIAN"],
  patientProfileId: null,
  staffId: "s-gp",
  clinicId: "u-opd",
} as unknown as Me;

const SESSION = {
  sessionId: "se-1",
  clinicId: "u-opd",
  sessionDate: today,
  startTime: "07:30",
  endTime: "12:00",
  rosteredClinicianCount: 2,
  expectedThroughputPerHour: "4",
  actualThroughputPerHour: null,
  capacity: 36,
  issuedTickets: 2,
  taken: 2,
  remaining: 34,
  partOfDay: "MORNING",
  status: "RUNNING",
};

function ticket(n: number, state: string) {
  return {
    appointmentId: `a-${n}`,
    reference: `APT-${n}`,
    clinicId: "u-opd",
    patientProfileId: `pp-${n}`,
    appointmentTypeId: "at-gen",
    clinicianProfileId: null,
    sessionId: "se-1",
    position: n,
    startAt: `${today}T07:00:00Z`,
    endAt: `${today}T07:30:00Z`,
    arrivalWindowStart: `${today}T07:00:00Z`,
    arrivalWindowEnd: `${today}T07:30:00Z`,
    state,
    channel: "ONLINE",
    bookedByRole: null,
    createdAt: `${today}T05:00:00Z`,
    version: 1,
  };
}

const POLICY = {
  holdMinutes: 5,
  lateGraceMinutes: 15,
  maxBypass: 1,
  inviteLeadMinutes: 5,
  inviteFanout: 3,
  inviteOpenMinutes: 20,
  earlyCallInvites: "desk",
  source: {
    holdMinutes: "default",
    lateGraceMinutes: "default",
    maxBypass: "default",
    inviteLeadMinutes: "default",
    inviteFanout: "default",
    inviteOpenMinutes: "default",
    earlyCallInvites: "default",
  },
};

const sent: { path: string; init?: { method?: string; json?: unknown } }[] = [];

function respond() {
  sent.length = 0;
  api.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
    sent.push({ path, init });
    if (path === "/clinicians")
      return {
        clinicians: [
          {
            clinicianProfileId: "s-surg",
            clinicId: "u-surg",
            givenName: "Emmanuel",
            familyName: "Ekane",
            specialty: "General surgery",
            languages: [],
          },
        ],
      };
    if (path === "/clinics")
      return {
        clinics: [
          { clinicId: "u-opd", name: "General Outpatient Department" },
          { clinicId: "u-surg", name: "Surgical Unit" },
        ],
      };
    if (path === "/appointment-types")
      return {
        appointmentTypes: [
          {
            appointmentTypeId: "at-gen",
            name: "General consultation",
            serviceLine: "GENERAL",
            durationUnits: null,
            clinicIds: ["u-opd"],
            bookableBy: "BOTH",
          },
          {
            appointmentTypeId: "at-minor",
            name: "Minor procedure",
            serviceLine: "PROCEDURE",
            durationUnits: 6,
            clinicIds: ["u-surg"],
            bookableBy: "STAFF",
          },
        ],
      };
    if (path.startsWith("/clinics/") && path.includes("/day")) return { appointments: [], patients: {} };
    if (path === "/clinics/u-opd/sessions") return { sessions: [SESSION] };
    if (path === "/sessions/se-1/queue")
      return {
        ...SESSION,
        appointments: [ticket(1, "ARRIVED"), ticket(2, "BOOKED")],
        patients: { "pp-1": { givenName: "Brice", familyName: "Tagne" }, "pp-2": { givenName: "Chantal", familyName: "Ekambi" } },
        waiting: 1,
        arrived: 1,
        inConsultation: 0,
        seen: 0,
        plannedPerHour: 8,
        actualPerHour: null,
      };
    if (path === "/sessions/se-1/next") return ticket(1, "IN_CONSULTATION");
    if (path === "/sessions/se-1/invites") return { invited: ["a-2"], openMinutes: 20 };
    if (path === "/clinics/u-opd/queue-policy") return POLICY;
    if (path.endsWith("/policy") || path.endsWith("/queue-policy")) return POLICY;
    if (/\/(decline|arrive|complete)$/.test(path)) return {};
    throw new Error(`unexpected ${path}`);
  });
}

function renderAt(path: string, me: Me) {
  const session = { state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
  render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            {staffRoutes}
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
}

/** Opens what is behind the three dots of a patient's card, and picks from it. */
async function pick(user: ReturnType<typeof userEvent.setup>, name: string, action: string) {
  await user.click(await screen.findByRole("button", { name: `More for ${name}` }));
  await user.click(within(await screen.findByRole("menu", { name: `More for ${name}` })).getByRole("menuitem", { name: action }));
}

/** Turns the page to another session from the menu under its title. */
async function turnTo(user: ReturnType<typeof userEvent.setup>, session: RegExp) {
  await user.click(await screen.findByRole("button", { name: /^Which session/ }));
  await user.click(await screen.findByRole("option", { name: session }));
}

describe("The queue and requests", () => {
  beforeEach(respond);

  it("shows the live queue in position order (FR-BKG-13)", async () => {
    renderAt("/console/queue", GP);
    const list = await screen.findByRole("region", { name: "Today's queue" });
    expect(await within(list).findByText("Brice Tagne")).toBeInTheDocument();
    const cards = within(within(list).getByRole("list")).getAllByRole("listitem");
    expect(cards.map((card) => card.textContent)).toEqual([
      expect.stringMatching(/^Place 1Brice Tagne.*, Next/),
      expect.stringMatching(/^Place 2Chantal Ekambi/),
    ]);
  });

  it("says the Sessions pace is per doctor, while the live queue shows the unit total", async () => {
    renderAt("/console/queue", GP);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Session" }));
    expect(await screen.findByText(/^8 an hour planned/)).toBeInTheDocument();
    await turnTo(user, /All sessions/);
    const sessions = await screen.findByRole("region", { name: "Sessions" });
    expect(await within(sessions).findByText("4 an hour per doctor, planned")).toBeInTheDocument();
  });

  it("lets a doctor call their next patient", async () => {
    const user = userEvent.setup();
    renderAt("/console/queue", GP);
    await user.click(await screen.findByRole("button", { name: "Call my next patient" }));
    expect(sent.some((s) => s.path === "/sessions/se-1/next" && s.init?.method === "POST")).toBe(true);
  });

  it("puts Queue in the outpatient department's menu only", async () => {
    renderAt("/console/queue", GP);
    expect((await screen.findAllByRole("link", { name: "Queue" })).length).toBeGreaterThan(0);
  });
});

/** The live queue with extra fields on the server's answer, as ADR 0022 adds them. */
function queueWith(extra: Record<string, unknown>) {
  const base = api.getMockImplementation()!;
  api.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
    const answer = (await base(path, init)) as Record<string, unknown>;
    return path === "/sessions/se-1/queue" ? { ...answer, ...extra } : answer;
  });
}

const DESK = { ...GP, roles: ["RECEPTIONIST"], staffId: "s-desk", personId: "p-desk" } as unknown as Me;
const soon = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString();

describe("The desk sees the cost of a call and who is held for (ADR 0022)", () => {
  beforeEach(respond);

  it("says who a call goes ahead of, on the card it is pressed from", async () => {
    queueWith({
      callPreview: {
        candidate: "a-1",
        bypassed: [{ appointmentId: "a-2", position: 2, windowEnd: soon(20) }],
        hold: null,
        expectedConsultMinutes: 15,
        wouldBreachWindow: false,
      },
    });
    renderAt("/console/queue", GP);
    expect(await screen.findByText(/Goes ahead of/)).toHaveTextContent(/Chantal Ekambi \(place 2, window ends/);
    // How long a consultation takes matters once it outlasts the window, and only then.
    expect(screen.queryByText(/takes about/)).not.toBeInTheDocument();
  });

  it("holds the doctor for a booked patient, and the desk may call anyway with a reason", async () => {
    const user = userEvent.setup();
    queueWith({
      callPreview: {
        candidate: null,
        bypassed: [],
        hold: { appointmentId: "a-2", position: 2, until: soon(4), running: true },
        expectedConsultMinutes: 15,
        wouldBreachWindow: false,
      },
      heldPhone: "+237691000004",
    });
    renderAt("/console/queue", GP);
    const now = await screen.findByRole("region", { name: "What to do next" });
    expect(within(now).getByText(/Doctor held, [34] min left/)).toBeInTheDocument();
    expect(within(now).getByRole("heading", { name: "Chantal Ekambi" })).toBeInTheDocument();
    expect(within(now).getByRole("link", { name: "+237 6 91 00 00 04" })).toHaveAttribute("href", "tel:+237691000004");
    expect(screen.queryByRole("button", { name: "Call my next patient" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Call anyway" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Call anyway" }));
    expect(within(dialog).getByText("Say why, in a few words.")).toBeInTheDocument();
    expect(sent.some((s) => s.path === "/sessions/se-1/next")).toBe(false);
    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Phoned: not coming today");
    await user.click(within(dialog).getByRole("button", { name: "Call anyway" }));
    const next = sent.find((s) => s.path === "/sessions/se-1/next");
    expect(next?.init?.json).toEqual({ overrideHold: true, reason: "Phoned: not coming today" });
  });

  it("asks for a confirm when the call would run past a bypassed patient's window", async () => {
    const user = userEvent.setup();
    queueWith({
      callPreview: {
        candidate: "a-1",
        bypassed: [{ appointmentId: "a-2", position: 2, windowEnd: soon(5) }],
        hold: null,
        expectedConsultMinutes: 20,
        wouldBreachWindow: true,
      },
    });
    renderAt("/console/queue", GP);
    expect(await screen.findByText(/takes about 20 min/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Call my next patient" }));
    expect(sent.some((s) => s.path === "/sessions/se-1/next")).toBe(false);
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Call now" }));
    expect(sent.some((s) => s.path === "/sessions/se-1/next" && s.init?.method === "POST")).toBe(true);
  });

  it("marks tickets that are late, urgent, not here yet or passed over", async () => {
    queueWith({
      appointments: [
        { ...ticket(1, "ARRIVED"), urgent: true, due: false, late: false, bypassCount: 0 },
        { ...ticket(2, "BOOKED"), due: true, late: false, bypassCount: 1 },
        { ...ticket(3, "BOOKED"), due: true, late: true, bypassCount: 0 },
      ],
    });
    renderAt("/console/queue", GP);
    const list = await screen.findByRole("region", { name: "Today's queue" });
    expect(await within(list).findByText("Urgent")).toBeInTheDocument();
    expect(within(list).getByText("Passed over")).toBeInTheDocument();
    expect(within(list).getByText("Late")).toBeInTheDocument();
    expect(within(list).getByText("Not here yet")).toBeInTheDocument();
  });
});

describe("The desk sees the fee each place will be asked for", () => {
  beforeEach(respond);

  it("shows the fee, Free, or nothing when the visit has no fee band", async () => {
    queueWith({
      appointments: [
        { ...ticket(1, "ARRIVED"), fee: { amountMinor: 5000, currency: "XAF" } },
        { ...ticket(2, "ARRIVED"), fee: { amountMinor: 0, currency: "XAF" } },
        { ...ticket(3, "ARRIVED"), fee: null },
        { ...ticket(4, "BOOKED"), fee: { amountMinor: 5000, currency: "XAF" } },
      ],
    });
    renderAt("/console/queue", GP);
    const list = await screen.findByRole("region", { name: "Today's queue" });
    const cards = within(await within(list).findByRole("list")).getAllByRole("listitem");
    // It is asked for once they are here, so it is on the card from then on.
    expect(cards[0]).toHaveTextContent("Fee 5,000 XAF");
    expect(cards[1]).toHaveTextContent("Fee Free");
    expect(cards[2]).not.toHaveTextContent(/Fee/);
    expect(cards[3]).not.toHaveTextContent(/Fee/);
  });

  it("tells the receptionist the walk-in fee in the dialog", async () => {
    const user = userEvent.setup();
    queueWith({ walkInFee: { amountMinor: 1500, currency: "XAF" } });
    renderAt("/console/queue", DESK);
    await user.click(await screen.findByRole("button", { name: "Add a walk-in" }));
    expect(await within(screen.getByRole("dialog")).findByText(/Fee 1,500 XAF, asked for at the hospital/)).toBeInTheDocument();
  });

  it("says nothing about a fee in the dialog when the type has none", async () => {
    const user = userEvent.setup();
    renderAt("/console/queue", DESK);
    await user.click(await screen.findByRole("button", { name: "Add a walk-in" }));
    expect(within(screen.getByRole("dialog")).queryByText(/Fee|free/)).not.toBeInTheDocument();
  });
});

describe("Only the receptionist marks a place urgent (ADR 0022, owner decision)", () => {
  beforeEach(respond);

  it("lets the receptionist mark a place urgent, with a reason", async () => {
    const user = userEvent.setup();
    renderAt("/console/queue", DESK);
    await pick(user, "Brice Tagne", "Mark as urgent");
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark urgent" }));
    expect(sent.some((s) => s.path.endsWith("/urgent"))).toBe(false);
    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Bleeding");
    await user.click(within(dialog).getByRole("button", { name: "Mark urgent" }));
    const marked = sent.find((s) => s.path === "/appointments/a-1/urgent");
    expect(marked?.init?.json).toEqual({ reason: "Bleeding" });
  });

  it("gives a clinician no way to mark one urgent", async () => {
    renderAt("/console/queue", GP);
    await userEvent.setup().click(await screen.findByRole("button", { name: "More for Brice Tagne" }));
    expect(within(await screen.findByRole("menu")).getAllByRole("menuitem").length).toBeGreaterThan(0);
    expect(screen.queryByRole("menuitem", { name: /urgent/i })).not.toBeInTheDocument();
  });
});

const MANAGER = { ...GP, roles: ["CLINIC_MANAGER"], staffId: "s-mgr", personId: "p-mgr" } as unknown as Me;

describe("The queue rules are set by level (ADR 0022)", () => {
  beforeEach(respond);

  it("lets the desk adjust one session, and leave a rule on the default", async () => {
    const user = userEvent.setup();
    queueWith({ policy: POLICY });
    renderAt("/console/queue", DESK);
    await user.click(await screen.findByRole("button", { name: "Session" }));
    await user.click(await screen.findByRole("button", { name: "Rules for today" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Save the rules" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: /^Hold the doctor for a booked patient/ }));
    await user.click(await screen.findByRole("option", { name: "8 min" }));
    await user.click(within(dialog).getByRole("button", { name: "Save the rules" }));
    const saved = sent.find((s) => s.path === "/sessions/se-1/policy");
    expect(saved?.init?.method).toBe("PATCH");
    expect(saved?.init?.json).toEqual({ holdMinutes: 8 });
  });

  it("gives a clinician no rules to set", async () => {
    queueWith({ policy: POLICY });
    renderAt("/console/queue", GP);
    await screen.findAllByText("Brice Tagne");
    await userEvent.click(screen.getByRole("button", { name: "Session" }));
    expect(screen.queryByRole("button", { name: "Rules for today" })).not.toBeInTheDocument();
    await turnTo(userEvent.setup(), /All sessions/);
    expect(await screen.findByText("Morning", { selector: "li b" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Queue rules/ })).not.toBeInTheDocument();
  });

  it("lets a unit manager set their unit's rules, read from the server", async () => {
    const user = userEvent.setup();
    renderAt("/console/queue", MANAGER);
    await turnTo(user, /All sessions/);
    await user.click(await screen.findByRole("button", { name: /^Queue rules/ }));
    const dialog = await screen.findByRole("dialog");
    expect((await within(dialog).findAllByText(/Now: 5 min, set by the built-in default/)).length).toBeGreaterThan(0);
    expect(sent.some((s) => s.path === "/clinics/u-opd/queue-policy" && (s.init?.method ?? "GET") === "GET")).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: /^Times a booked patient may be passed over/ }));
    await user.click(await screen.findByRole("option", { name: "Twice" }));
    await user.click(within(dialog).getByRole("button", { name: "Save the rules" }));
    const saved = sent.find((s) => s.path === "/clinics/u-opd/queue-policy" && s.init?.method === "PATCH");
    expect(saved?.init?.json).toEqual({ maxBypass: 2 });
  });
});

describe("The desk invites booked patients to come earlier (ADR 0022 R4)", () => {
  beforeEach(respond);

  const INVITES = { mode: "desk", fanout: 3, openMinutes: 20, open: 0, eligible: ["a-2"] };

  it("sends the invitations the rules allow, and says how many", async () => {
    const user = userEvent.setup();
    queueWith({ invites: INVITES, appointments: [ticket(2, "BOOKED")] });
    renderAt("/console/queue", DESK);
    await user.click(await screen.findByRole("button", { name: "Invite to come earlier" }));
    const posted = sent.find((s) => s.path === "/sessions/se-1/invites");
    expect(posted?.init?.method).toBe("POST");
    expect(await screen.findByText(/1 patient is invited to come earlier/)).toBeInTheDocument();
  });

  it("says who was asked, with no button, when nobody can be invited now", async () => {
    queueWith({ invites: { ...INVITES, eligible: [], open: 3 }, appointments: [ticket(2, "BOOKED")] });
    renderAt("/console/queue", DESK);
    expect(await screen.findByText(/^3 invitations are out/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite to come earlier" })).not.toBeInTheDocument();
  });

  it("gives a clinician no invite button", async () => {
    queueWith({ invites: INVITES, appointments: [ticket(2, "BOOKED")] });
    renderAt("/console/queue", GP);
    await screen.findAllByText("Chantal Ekambi");
    expect(screen.queryByRole("button", { name: "Invite to come earlier" })).not.toBeInTheDocument();
  });

  it("marks each invitation by where it stands, without moving anyone", async () => {
    const open = { status: "open", sentAt: soon(-1), expiresAt: soon(19), answer: null, eta: null };
    queueWith({
      invites: { ...INVITES, eligible: [], open: 1 },
      appointments: [
        { ...ticket(1, "BOOKED"), invite: open },
        { ...ticket(2, "BOOKED"), invite: { ...open, status: "accepted", answer: "YES", eta: soon(15) } },
        { ...ticket(3, "BOOKED"), invite: { ...open, status: "declined", answer: "NO" } },
        { ...ticket(4, "BOOKED"), invite: { ...open, status: "expired" } },
      ],
    });
    renderAt("/console/queue", DESK);
    const list = await screen.findByRole("region", { name: "Today's queue" });
    expect(await within(list).findByText("Invited")).toBeInTheDocument();
    expect(within(list).getByText(/^Coming by/)).toBeInTheDocument();
    expect(within(list).getByText("Said no")).toBeInTheDocument();
    expect(within(list).getByText("Invite ended")).toBeInTheDocument();
  });

  it("sets the invitation rules by level, in the same dialog", async () => {
    const user = userEvent.setup();
    queueWith({ policy: POLICY });
    renderAt("/console/queue", DESK);
    await user.click(await screen.findByRole("button", { name: "Session" }));
    await user.click(await screen.findByRole("button", { name: "Rules for today" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /^Invitations out at once/ }));
    await user.click(await screen.findByRole("option", { name: "5" }));
    await user.click(within(dialog).getByRole("button", { name: /^Who sends invitations/ }));
    await user.click(await screen.findByRole("option", { name: "Sent by themselves" }));
    await user.click(within(dialog).getByRole("button", { name: "Save the rules" }));
    const saved = sent.find((s) => s.path === "/sessions/se-1/policy");
    expect(saved?.init?.json).toEqual({ inviteFanout: 5, earlyCallInvites: "auto" });
  });
});

describe("The one thing to do next, and nothing hidden when there is nothing", () => {
  beforeEach(respond);

  it("shows a doctor the patient in front of them, and finishes the consultation", async () => {
    const user = userEvent.setup();
    queueWith({ appointments: [{ ...ticket(1, "IN_CONSULTATION"), clinicianProfileId: "s-gp" }, ticket(2, "ARRIVED")] });
    renderAt("/console/queue", GP);
    const mine = await screen.findByRole("region", { name: "With you now" });
    expect(within(mine).getByText("Brice Tagne")).toBeInTheDocument();
    await user.click(within(mine).getByRole("button", { name: "Done" }));
    expect(sent.some((s) => s.path === "/appointments/a-1/complete" && s.init?.method === "POST")).toBe(true);
  });

  it("asks the desk which doctor is free before it can call", async () => {
    renderAt("/console/queue", DESK);
    expect(await screen.findByRole("button", { name: "Call next patient" })).toBeDisabled();
  });

  it("records an arrival from the patient's own card", async () => {
    const user = userEvent.setup();
    renderAt("/console/queue", DESK);
    await user.click(await screen.findByRole("button", { name: "Chantal Ekambi has arrived" }));
    expect(sent.some((s) => s.path === "/appointments/a-2/arrive" && s.init?.method === "POST")).toBe(true);
    expect(await screen.findByText("Chantal Ekambi is here and can be called.")).toBeInTheDocument();
  });

  it("finds a place in the session, and says when nobody matches", async () => {
    const user = userEvent.setup();
    renderAt("/console/queue", DESK);
    const box = await screen.findByRole("combobox", { name: "Name, place or reference" });
    await user.type(box, "Chantal");
    const list = screen.getByRole("region", { name: "Today's queue" });
    expect(within(list).getByText("Chantal Ekambi")).toBeInTheDocument();
    expect(within(list).queryByText("Brice Tagne")).not.toBeInTheDocument();
    await user.clear(box);
    await user.type(box, "zzz");
    expect(within(list).getByText(/No one here matches/)).toBeInTheDocument();
  });

  it("offers a place when nobody has one", async () => {
    queueWith({ appointments: [] });
    renderAt("/console/queue", DESK);
    expect(await screen.findByText("Nobody has a place yet")).toBeInTheDocument();
  });

  it.each([
    [MANAGER, true],
    [DESK, false],
  ])("tells who publishes when there is no session today", async (me, publishes) => {
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: never) =>
      path === "/clinics/u-opd/sessions" ? { sessions: [] } : base(path, init),
    );
    renderAt("/console/queue", me);
    expect(await screen.findByText("No session today")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: "Publish a session" }).length > 0).toBe(publishes);
  });

  it("says the queue could not be read, and reads it again", async () => {
    const user = userEvent.setup();
    const base = api.getMockImplementation()!;
    let broken = true;
    api.mockImplementation(async (path: string, init?: never) => {
      if (path === "/sessions/se-1/queue" && broken) throw new Error("down");
      return base(path, init);
    });
    renderAt("/console/queue", DESK);
    expect(await screen.findByText("The queue could not be loaded")).toBeInTheDocument();
    broken = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findAllByText("Brice Tagne")).length).toBeGreaterThan(0);
  });

  const closing = (tickets: unknown[], session = {}) => {
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: never) => {
      sent.push({ path, init });
      if (path === "/clinics/u-opd/sessions") return { sessions: [{ ...SESSION, ...session }] };
      if (path.endsWith("/close")) return { ...SESSION, cancelled: 1 };
      const answer = await base(path, init);
      return path === "/sessions/se-1/queue" ? { ...answer, appointments: tickets } : answer;
    });
  };

  it("does not close a session on somebody who is here, even after its hours", async () => {
    const user = userEvent.setup();
    closing([ticket(1, "ARRIVED"), ticket(2, "BOOKED")], { startTime: "00:00", endTime: "00:01" });
    renderAt("/console/queue?view=sessions", MANAGER);
    await user.click(await screen.findByRole("button", { name: /^Close Morning/ }));
    const dialog = screen.getByRole("alertdialog");
    expect(await within(dialog).findByText("1 patient is here. See them before closing.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Close the session" })).toBeDisabled();
  });

  it("asks before it closes a session for good, and says who is called off", async () => {
    const user = userEvent.setup();
    closing([ticket(1, "COMPLETED"), ticket(2, "BOOKED"), { ...ticket(3, "BOOKED"), late: true }]);
    renderAt("/console/queue?view=sessions", MANAGER);
    await user.click(await screen.findByRole("button", { name: /^Close Morning/ }));
    expect(sent.some((s) => s.path.endsWith("/close"))).toBe(false);
    // The one already late did not come, and is not called off.
    expect(await screen.findByText(/^1 patient still waits/)).toBeInTheDocument();
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Close the session" }));
    expect(sent.some((s) => s.path === "/sessions/se-1/close")).toBe(true);
    expect(await screen.findByText("The session is closed. 1 patient was cancelled and told.")).toBeInTheDocument();
  });

  it("lets the desk say how many doctors are left, and that none means closing", async () => {
    const user = userEvent.setup();
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      sent.push({ path, init });
      return init?.method === "PATCH" ? { ...SESSION, moved: 4 } : base(path, init);
    });
    renderAt("/console/queue?view=sessions", DESK);
    await user.click(await screen.findByRole("button", { name: /^2 doctors, Morning/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/No doctor left\? Close the session instead/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: /Doctors/ }));
    await user.click(screen.getByRole("option", { name: "1 doctor" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(sent.find((s) => s.init?.method === "PATCH")).toMatchObject({
      path: "/sessions/se-1",
      init: { json: { rosteredClinicianCount: 1 } },
    });
    expect(await screen.findByText("Saved. 4 arrival times moved.")).toBeInTheDocument();
  });

  it("needs the number to call back before it gives a place to someone who phoned", async () => {
    const user = userEvent.setup();
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      sent.push({ path, init });
      if (path.startsWith("/patients"))
        return {
          results: [
            { patientProfileId: "pp-9", givenName: "Rose", familyName: "Nana", phoneE164: null, patientNumber: "P-9", dateOfBirth: null },
          ],
        };
      if (path.endsWith("/tickets")) return { ...ticket(3, "BOOKED") };
      return base(path, init);
    });
    renderAt("/console/queue", DESK);
    await user.click(await screen.findByRole("button", { name: "Add a walk-in" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name, mobile or patient number"), "Nana");
    await user.click(await within(dialog).findByRole("button", { name: /Rose Nana/ }));
    expect(within(dialog).getByText("They are marked as here and can be called.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "By phone" }));
    await user.click(within(dialog).getByRole("button", { name: "Give a place" }));
    expect(await within(dialog).findByText("Enter the whole number.")).toBeInTheDocument();
    expect(sent.some((s) => s.path.endsWith("/tickets"))).toBe(false);
    await user.type(within(dialog).getByLabelText("Number to call back"), "691000009");
    await user.click(within(dialog).getByRole("button", { name: "Give a place" }));
    expect(sent.find((s) => s.path.endsWith("/tickets"))?.init?.json).toEqual({
      patientProfileId: "pp-9",
      channel: "PHONE",
      callbackPhone: "+237691000009",
    });
    expect(await screen.findByText("Rose Nana has place 3.")).toBeInTheDocument();
  });

  it("says a press with no answer may have gone through, and why a doctor cannot be sent another patient", async () => {
    const user = userEvent.setup();
    const base = api.getMockImplementation()!;
    let failure = new ApiError(0, "no answer", undefined, true);
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      sent.push({ path, init });
      if (path.endsWith("/next")) throw failure;
      return base(path, init);
    });
    renderAt("/console/queue", GP);
    const call = await screen.findByRole("button", { name: "Call my next patient" });
    const reads = () => sent.filter((s) => s.path === "/sessions/se-1/queue").length;
    const before = reads();
    await user.click(call);
    expect(await screen.findByText(/may have gone through/)).toBeInTheDocument();
    expect(reads()).toBeGreaterThan(before);
    failure = new ApiError(409, "busy", { rule: "DOCTOR_HAS_PATIENT", reference: "APT-7" });
    await user.click(call);
    expect(await screen.findByText(/That doctor still has a patient \(APT-7\)/)).toBeInTheDocument();
  });

  it("records what an invited patient told the desk on the phone", async () => {
    const user = userEvent.setup();
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: never) => {
      sent.push({ path, init });
      if (path.endsWith("/invite-reply")) return {};
      const answer = await base(path, init);
      if (path !== "/sessions/se-1/queue") return answer;
      return {
        ...answer,
        appointments: [{ ...ticket(2, "BOOKED"), invite: { status: "open", sentAt: "", expiresAt: "", answer: null, eta: null } }],
      };
    });
    renderAt("/console/queue", DESK);
    await pick(user, "Chantal Ekambi", "Not coming earlier");
    expect(sent.find((s) => s.path === "/appointments/a-2/invite-reply")?.init?.json).toEqual({ answer: "NO" });
  });
});

describe("What the queue lets each person do (2026-12-25)", () => {
  beforeEach(respond);

  it("registers someone new without leaving the queue, and gives them the place", async () => {
    const user = userEvent.setup();
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      sent.push({ path, init });
      if (path === "/patients" && init?.method === "POST")
        return { patientProfileId: "pp-new", givenName: "Rose", familyName: "Nana", phoneE164: "+237677000009", patientNumber: "P-10" };
      if (path.startsWith("/patients")) return { results: [], more: false };
      if (path.endsWith("/tickets")) return ticket(3, "ARRIVED");
      return base(path, init);
    });
    renderAt("/console/queue", DESK);
    await user.click(await screen.findByRole("button", { name: "Add a walk-in" }));
    await user.type(screen.getByLabelText("Name, mobile or patient number"), "Rose Nana");
    await user.click(await screen.findByRole("button", { name: "Register a patient" }));
    await user.type(screen.getByLabelText("Mobile number"), "677000009");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(await screen.findByRole("radio", { name: "Yes" }));
    await user.click(screen.getByRole("button", { name: "Save patient" }));
    await user.click(await screen.findByRole("button", { name: "Give a place" }));
    expect(sent.find((s) => s.path.endsWith("/tickets"))?.init?.json).toEqual({ patientProfileId: "pp-new", channel: "WALK_IN" });
  });

  it("opens only a doctor's own patients, and every one for the desk", async () => {
    queueWith({ appointments: [{ ...ticket(1, "IN_CONSULTATION"), clinicianProfileId: "s-gp" }, ticket(2, "BOOKED")] });
    renderAt("/console/queue", GP);
    await screen.findAllByText("Brice Tagne");
    expect(screen.getAllByText("Chantal Ekambi").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Place 2.*Chantal Ekambi/ })).not.toBeInTheDocument();
  });

  it("records that a patient did not come, once their time and the grace have passed", async () => {
    const gone = new Date(Date.now() - 60 * 60000).toISOString();
    queueWith({ appointments: [{ ...ticket(2, "BOOKED"), endAt: gone, late: true }] });
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith("/no-show")) return void sent.push({ path, init });
      return base(path, init);
    });
    renderAt("/console/queue", DESK);
    await pick(userEvent.setup(), "Chantal Ekambi", "Did not come");
    expect(sent.some((s) => s.path === "/appointments/a-2/no-show")).toBe(true);
  });

  it("adr_0033: puts right a wrong arrival or a patient who left, from their own card", async () => {
    queueWith({ appointments: [ticket(1, "ARRIVED"), ticket(2, "BOOKED")] });
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (/\/(undo|left)$/.test(path)) return void sent.push({ path, init });
      return base(path, init);
    });
    renderAt("/console/queue", DESK);
    const user = userEvent.setup();
    await pick(user, "Brice Tagne", "Undo the arrival");
    const undo = within(await screen.findByRole("dialog"));
    // The cursor waits in the box, and nothing is wrong yet.
    expect(undo.getByLabelText("Reason")).toHaveFocus();
    expect(undo.queryByRole("alert")).not.toBeInTheDocument();
    await user.type(undo.getByLabelText("Reason"), "Wrong patient");
    await user.click(undo.getByRole("button", { name: "Undo arrival" }));
    expect(await screen.findByText("The arrival of Brice Tagne is taken back.")).toBeInTheDocument();
    expect(sent.find((s) => s.path === "/appointments/a-1/undo")?.init?.json).toEqual({ reason: "Wrong patient" });
    await pick(user, "Brice Tagne", "Left before being seen");
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Record that they left" }));
    expect(sent.some((s) => s.path === "/appointments/a-1/left")).toBe(true);
    // Somebody still expected can be neither.
    await user.click(await screen.findByRole("button", { name: "More for Chantal Ekambi" }));
    const others = within(await screen.findByRole("menu"));
    expect(others.getByRole("menuitem", { name: "Mark as urgent" })).toBeInTheDocument();
    expect(others.queryByRole("menuitem", { name: /Undo|Left/ })).not.toBeInTheDocument();
  });

  it("adr_0033: takes nothing back in a closed session", async () => {
    queueWith({ status: "CLOSED", appointments: [ticket(1, "NO_SHOW")] });
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: { method?: string }) =>
      path === "/clinics/u-opd/sessions" ? { sessions: [{ ...SESSION, status: "CLOSED" }] } : base(path, init),
    );
    renderAt("/console/queue?show=done", DESK);
    await screen.findAllByText("Brice Tagne");
    expect(screen.queryByRole("button", { name: "More for Brice Tagne" })).not.toBeInTheDocument();
  });
});

describe("One strong card, for the next thing to do (2026-12-26)", () => {
  beforeEach(respond);

  it("points at the doctor when the desk calls with nobody chosen, and calls nobody", async () => {
    const user = userEvent.setup();
    renderAt("/console/queue", DESK);
    await screen.findByRole("button", { name: /^Doctor/ });
    // Nobody works in this unit in the seed, so there is nobody to choose.
    expect(screen.getByRole("button", { name: "Call next patient" })).toBeDisabled();
    cleanup();
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: never) =>
      path === "/clinicians"
        ? { clinicians: [{ clinicianProfileId: "s-gp", clinicId: "u-opd", givenName: "Walters", familyName: "Mbua", languages: [] }] }
        : base(path, init),
    );
    renderAt("/console/queue", DESK);
    const call = await screen.findByRole("button", { name: "Call next patient" });
    await waitFor(() => expect(call).toBeEnabled());
    await user.click(call);
    expect(screen.getByRole("alert")).toHaveTextContent("Choose the doctor who is free first.");
    expect(sent.some((s) => s.path === "/sessions/se-1/next")).toBe(false);
    await user.click(screen.getByRole("button", { name: /^Doctor/ }));
    await user.click(await screen.findByRole("option", { name: /Mbua/ }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(call);
    expect(sent.find((s) => s.path === "/sessions/se-1/next")?.init?.json).toEqual({ clinicianProfileId: "s-gp" });
  });

  it("offers a doctor no other call until the patient in the room is done with", async () => {
    queueWith({ appointments: [{ ...ticket(1, "IN_CONSULTATION"), clinicianProfileId: "s-gp" }, ticket(2, "ARRIVED")] });
    renderAt("/console/queue", GP);
    const mine = await screen.findByRole("region", { name: "With you now" });
    expect(within(mine).getByRole("button", { name: "Done" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Call my next patient" })).not.toBeInTheDocument();
    expect(screen.getByText("After this, Chantal Ekambi, place 2")).toBeInTheDocument();
  });

  it("shows no strong card once everyone has been called", async () => {
    queueWith({ appointments: [ticket(1, "COMPLETED")] });
    renderAt("/console/queue", DESK);
    expect(await screen.findByText("Everyone has been called")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "What to do next" })).not.toBeInTheDocument();
  });

  describe("on a phone", () => {
    const width = window.innerWidth;
    beforeEach(() => {
      window.innerWidth = 390;
    });
    afterEach(() => {
      window.innerWidth = width;
    });

    it("says who a call goes ahead of in one sentence, and the rest when asked", async () => {
      const user = userEvent.setup();
      queueWith({
        callPreview: {
          candidate: "a-1",
          bypassed: [{ appointmentId: "a-2", position: 2, windowEnd: soon(20) }],
          hold: null,
          expectedConsultMinutes: 15,
          wouldBreachWindow: false,
        },
      });
      renderAt("/console/queue", GP);
      expect(await screen.findByText(/^Ahead of Chantal Ekambi, not here yet/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Why" }));
      expect(screen.getByText(/Goes ahead of Chantal Ekambi \(place 2, window ends/)).toBeInTheDocument();
    });

    it("says it in full unasked when the call would run past someone's time", async () => {
      queueWith({
        callPreview: {
          candidate: "a-1",
          bypassed: [{ appointmentId: "a-2", position: 2, windowEnd: soon(5) }],
          hold: null,
          expectedConsultMinutes: 20,
          wouldBreachWindow: true,
        },
      });
      renderAt("/console/queue", GP);
      expect(await screen.findByText(/takes about 20 min/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Why" })).not.toBeInTheDocument();
    });

    it("opens the search from the top, and closing it empties it", async () => {
      const user = userEvent.setup();
      renderAt("/console/queue", DESK);
      await screen.findAllByText("Brice Tagne");
      expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Name, place or reference" }));
      expect(screen.getByRole("combobox")).toHaveFocus();
      await user.type(screen.getByRole("combobox"), "Chantal");
      expect(screen.queryByText("Brice Tagne")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Close the search" }));
      expect((await screen.findAllByText("Brice Tagne")).length).toBeGreaterThan(0);
    });
  });
});
