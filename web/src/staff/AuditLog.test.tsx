import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import en from "../i18n/locales/en/audit.json";
import { ACTION_LABEL } from "./AuditLog";
import { actionKey, type AuditEntry, byDay, subjectName } from "./auditView";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
const exportAudit = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  apiAll: (path: string) => api(path),
}));

vi.mock("../utils/auditExport", () => ({ exportAudit }));

const MANAGER = {
  personId: "p-mgr",
  givenName: "Rodrigue",
  familyName: "Owona",
  tenantId: "t-1",
  roles: ["CLINIC_MANAGER"],
  patientProfileId: null,
  staffId: "s-mgr",
  clinicId: "c-med",
} as unknown as Me;

const ADMIN = { ...MANAGER, personId: "p-admin", roles: ["TENANT_ADMIN"], clinicId: null } as unknown as Me;
const DESK = { ...MANAGER, personId: "p-desk", roles: ["RECEPTIONIST"] } as unknown as Me;

const ENTRIES = [
  {
    auditEntryId: "au-1",
    occurredAt: "2026-09-27T08:15:00Z",
    actorPersonId: "p-desk",
    actorName: "Nadine Fotso",
    actorRole: "RECEPTIONIST",
    action: "schedule.day",
    kind: "READ",
    subjectType: "CLINIC",
    subjectId: "c-med",
    clinicId: "c-med",
    patientCount: 9,
    reason: null,
    flags: [],
    source: { ip: "196.202.10.20" },
  },
  {
    auditEntryId: "au-2",
    occurredAt: "2026-09-27T07:05:00Z",
    actorPersonId: "p-doc",
    actorName: "Jean-Paul Nkoulou",
    actorRole: "CLINICIAN",
    action: "appointment.cancel",
    kind: "WRITE",
    subjectType: "APPOINTMENT",
    subjectId: "a-1",
    clinicId: "c-med",
    patientCount: 1,
    reason: "Clinician called away",
    flags: ["POTENTIAL_SELF_BENEFIT"],
    source: { ip: "196.202.10.21" },
  },
];

const WEEK = {
  total: 7,
  flagged: 1,
  actors: [
    {
      actorPersonId: "p-doc",
      actorName: "Jean-Paul Nkoulou",
      actorRole: "CLINICIAN",
      cancellations: 2,
      reschedules: 0,
      disrupted: 5,
      flagged: 1,
      changes: [
        {
          auditEntryId: "au-2",
          occurredAt: "2026-09-27T07:05:00Z",
          action: "appointment.cancel",
          appointmentId: "a-1",
          reason: "Clinician called away",
          flags: ["POTENTIAL_SELF_BENEFIT"],
        },
        {
          auditEntryId: "au-3",
          occurredAt: "2026-09-26T07:05:00Z",
          action: "appointment.cancel",
          appointmentId: "a-2",
          reason: null,
          flags: [],
        },
        {
          auditEntryId: "au-4",
          occurredAt: "2026-09-25T07:05:00Z",
          action: "availability.time_off",
          appointmentId: null,
          patients: 5,
          reason: null,
          flags: [],
        },
      ],
    },
  ],
};

const asked: string[] = [];
/** An answer other than the usual one, by the start of its address. */
let instead: Record<string, unknown> = {};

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
    if (path === "/clinics") return { clinics: [{ clinicId: "c-med", name: "Medical Outpatient Unit" }] };
    if (path === "/appointment-types") return { appointmentTypes: [] };
    if (path.startsWith("/clinics/")) return { appointments: [], patients: {} };
    if (path.startsWith("/audit/changes")) return { week: "2026-09-21", to: "2026-09-27", actors: [], total: 0, flagged: 0 };
    if (path.startsWith("/audit?")) {
      const kind = new URL(path, "http://x").searchParams.get("kind");
      const entries = ENTRIES.filter((e) => !kind || e.kind === kind);
      return {
        from: "2026-09-21",
        to: "2026-09-27",
        count: entries.length,
        nextCursor: null,
        entries,
        actors: [
          { personId: "p-doc", name: "Jean-Paul Nkoulou", role: "CLINICIAN" },
          { personId: "p-desk", name: "Nadine Fotso", role: "RECEPTIONIST" },
        ],
        actions: ["appointment.cancel", "schedule.day"],
      };
    }
    throw new Error(`unexpected ${path}`);
  });
}

function renderLog(me: Me = MANAGER, at = "/console/audit?view=log") {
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

const sentence = (name: string, words: string) => (_: string, node: Element | null) =>
  node?.className === "log-sentence" && node.textContent === `${name} ${words}`;
const VIEWED = sentence("Nadine Fotso", "looked at the day of Medical Outpatient Unit");

/** The choices of what is shown: one line of words, on a phone and on a tablet. */
const choices = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole("button", { name: /Change what is shown$/ }));
  return within(await screen.findByRole("dialog", { name: "What to show" }));
};

describe("Audit log", () => {
  beforeEach(respond);

  it("says who did what, to what, when, to how many patients, and from where (FR-ADM-04)", async () => {
    renderLog();
    const viewed = (await screen.findByText(VIEWED)).closest("li")!;
    expect(within(viewed).getByText("9 patients")).toBeInTheDocument();
    expect(within(viewed).getByText("From 196.202.10.20")).toBeInTheDocument();
    expect(within(viewed).getByText("Read only")).toBeInTheDocument();
    // The sentence names the unit already, so the line under it does not.
    expect(within(viewed).getByText("Receptionist")).toBeInTheDocument();
    const cancelled = screen.getByText(sentence("Jean-Paul Nkoulou", "cancelled a visit")).closest("li")!;
    expect(within(cancelled).getByText("08:05")).toBeInTheDocument();
    expect(within(cancelled).getByText("Reason given: Clinician called away")).toBeInTheDocument();
    expect(within(cancelled).getByText("Near their own visit")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^Sun 27 Sep/ })).toBeInTheDocument();
  });

  it("says what a role was and what it became (FR-ACC-18)", async () => {
    respond();
    instead = {
      "/audit?": {
        count: 1,
        nextCursor: null,
        actors: [],
        actions: [],
        entries: [
          {
            ...ENTRIES[0],
            action: "staff.update_roles",
            kind: "WRITE",
            patientCount: 0,
            changes: [
              { field: "roles", before: ["RECEPTIONIST"], after: ["CLINIC_MANAGER"] },
              { field: "queueHoldMinutes", before: 10, after: 15 },
              { field: "openingHours", before: {}, after: { "0": {} } },
              { field: "phoneE164", before: null, after: "+12025550199" },
            ],
          },
        ],
      },
    };
    renderLog();
    expect(
      await screen.findByText(
        "Role: Receptionist, now Unit manager; Queue hold minutes: 10, now 15; Opening hours changed and 1 more, in the export",
      ),
    ).toBeInTheDocument();
  });

  it("asks for a week by default, and today when chosen", async () => {
    const user = userEvent.setup();
    renderLog();
    await screen.findByText(VIEWED);
    expect(asked.find((p) => p.startsWith("/audit?"))).toMatch(/from=.*&to=/);
    await user.click((await choices(user)).getByRole("button", { name: "Period: Last 7 days" }));
    await user.click(await screen.findByRole("option", { name: "Today" }));
    await waitFor(() => {
      const ask = new URL(asked.filter((p) => p.startsWith("/audit?")).at(-1)!, "http://x").searchParams;
      expect(ask.get("from")).toBe(ask.get("to"));
    });
  });

  it("reads the days up to one that is picked (FR-ADM-04)", async () => {
    const user = userEvent.setup();
    renderLog(MANAGER, "/console/audit?view=log&to=2026-08-14");
    await screen.findByText(VIEWED);
    const asks = () => new URL(asked.filter((p) => p.startsWith("/audit?")).at(-1)!, "http://x").searchParams;
    expect([asks().get("from"), asks().get("to")]).toEqual(["2026-08-08", "2026-08-14"]);
    await user.click((await choices(user)).getByRole("button", { name: /^Last day to show: .*14 Aug/ }));
    await user.click(await screen.findByRole("button", { name: "Today" }));
    await waitFor(() => expect(asks().get("to")).not.toBe("2026-08-14"));
  });

  it("names whose account it was, and says which address the web host reported", async () => {
    respond();
    instead = {
      "/audit?": {
        count: 1,
        nextCursor: null,
        actors: [],
        actions: [],
        entries: [
          {
            ...ENTRIES[0],
            action: "staff.suspend",
            kind: "WRITE",
            patientCount: 0,
            subjectType: "STAFF",
            subjectId: "s-9",
            subjectName: "Ruth Abena",
            source: { ip: "198.51.100.7", reportedIp: "196.202.10.20" },
          },
        ],
      },
    };
    renderLog();
    expect(await screen.findByText(/Ruth Abena/)).toBeInTheDocument();
    expect(screen.getByText(/196\.202\.10\.20/)).toBeInTheDocument();
    expect(screen.queryByText(/198\.51\.100\.7/)).not.toBeInTheDocument();
  });

  it("filters by kind, person and action", async () => {
    const user = userEvent.setup();
    renderLog();
    await screen.findByText(VIEWED);
    const shown = await choices(user);
    await user.click(shown.getByRole("button", { name: "Show: Everything" }));
    await user.click(await screen.findByRole("option", { name: "Only changed" }));
    expect(await screen.findByText("1 action")).toBeInTheDocument();
    expect(asked.at(-1)).toContain("kind=WRITE");
    await user.click(shown.getByRole("button", { name: "Who: Anyone" }));
    await user.click(await screen.findByRole("option", { name: "Nadine Fotso" }));
    await waitFor(() => expect(asked.at(-1)).toContain("actor=p-desk"));
    await user.click(await shown.findByRole("button", { name: "Action: Any action" }));
    await user.click(await screen.findByRole("option", { name: "Cancelled a visit" }));
    await waitFor(() => expect(asked.at(-1)).toContain("action=appointment.cancel"));
    // The one line says all of it once the choices are put away.
    await user.click(shown.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: /^Last 7 days, Nadine Fotso, Cancelled a visit, Only changed\./ })).toBeInTheDocument();
  });

  it("has each choice in the bar on a wide screen", async () => {
    vi.stubGlobal("innerWidth", 1280);
    try {
      renderLog();
      await screen.findByText(VIEWED);
      for (const name of ["Period: Last 7 days", "Who: Anyone", "Action: Any action", "Show: Everything"])
        expect(screen.getByRole("button", { name })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Change what is shown$/ })).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says who signed in and who could not, without a count of patients (ADR 0037)", async () => {
    const signIn = { ...ENTRIES[0], kind: "SIGN_IN", subjectType: "STAFF", patientCount: 0, source: { ip: "196.202.10.20" } };
    instead = {
      "/audit?": {
        count: 2,
        nextCursor: null,
        actors: [],
        actions: ["sign_in.locked"],
        entries: [
          { ...signIn, auditEntryId: "in-1", action: "sign_in.locked", flags: ["TOO_MANY_TRIES"] },
          { ...signIn, auditEntryId: "in-2", action: "sign_in.unknown", actorPersonId: "", actorName: "Unknown account", actorRole: null },
        ],
      },
    };
    renderLog(ADMIN, "/console/audit?kind=SIGN_IN");
    expect(await screen.findByText("was stopped after too many wrong tries")).toBeInTheDocument();
    expect(screen.getByText("Too many wrong tries")).toBeInTheDocument();
    expect(screen.getByText("Someone")).toBeInTheDocument();
    expect(screen.queryByText("Unknown account")).not.toBeInTheDocument();
    expect(screen.queryByText("No patient data")).not.toBeInTheDocument();
    expect(asked.some((path) => path.includes("kind=SIGN_IN"))).toBe(true);
  });

  it("turns the service's pages and comes back", async () => {
    const user = userEvent.setup();
    instead = { "/audit?": { count: 51, nextCursor: "next", entries: ENTRIES, actors: [], actions: [] } };
    renderLog();
    await screen.findByText(VIEWED);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(asked.at(-1)).toContain("cursor=next"));
    await user.click(await screen.findByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(asked.at(-1)).not.toContain("cursor"));
  });

  it("downloads what is shown, as Excel or PDF, and says it is recorded", async () => {
    const user = userEvent.setup();
    const file = { from: "2026-12-01", to: "2026-12-07", columns: ["Who"], rows: [["Ama Testeur"]] };
    instead = { "/audit/export?": file };
    renderLog(MANAGER, "/console/audit?view=log&kind=WRITE");
    await user.click(await screen.findByRole("button", { name: "Download the log" }));
    const menu = await screen.findByRole("menu", { name: "Download the log" });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(2);
    await user.click(within(menu).getByRole("menuitem", { name: /^Excel/ }));
    await waitFor(() => expect(exportAudit).toHaveBeenCalledWith("xlsx", file, expect.objectContaining({ hospital: expect.any(String) })));
    expect(asked.some((path) => /^\/audit\/export\?.*kind=WRITE/.test(path))).toBe(true);
    expect(await screen.findByText(/The download is recorded in the log/)).toBeInTheDocument();
  });

  it("says when nothing was recorded, when nothing matches and when it could not be read", async () => {
    const user = userEvent.setup();
    instead = { "/audit?": { count: 0, nextCursor: null, entries: [], actors: [], actions: [] } };
    renderLog();
    expect(await screen.findByText("Nothing recorded in this period")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download the log" })).not.toBeInTheDocument();
    const shown = await choices(user);
    await user.click(shown.getByRole("button", { name: /^Show: / }));
    await user.click(await screen.findByRole("option", { name: "Only opened" }));
    await user.click(shown.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("No action matches")).toBeInTheDocument();
    instead = { "/audit?": new Error("down") };
    await user.click(screen.getByRole("button", { name: "Clear the filters" }));
    expect(await screen.findByText("The log could not be loaded")).toBeInTheDocument();
    instead = {};
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(VIEWED)).toBeInTheDocument();
  });

  it("opens a unit manager on the week's changes and an administrator on the log (FR-STF-13)", async () => {
    renderLog(MANAGER, "/console/audit");
    expect(await screen.findByText("Staff moved or cancelled no visit this week")).toBeInTheDocument();
    renderLog(ADMIN, "/console/audit");
    expect(await screen.findByText(VIEWED)).toBeInTheDocument();
  });

  it("lists a week's changes by person, with the reason, the flag and the visit", async () => {
    instead = { "/audit/changes": WEEK };
    renderLog(MANAGER, "/console/audit");
    expect(await screen.findByText("7 visits changed by staff")).toBeInTheDocument();
    const theirs = screen.getByRole("region", { name: "Jean-Paul Nkoulou" });
    expect(within(theirs).getByText("Clinician, 2 cancelled, 5 patients need a new time")).toBeInTheDocument();
    const [flagged, other, away] = within(theirs).getAllByRole("listitem");
    expect(within(flagged!).getByText("Near their own visit")).toBeInTheDocument();
    expect(within(flagged!).getByRole("link", { name: /^Cancelled a visit/ })).toHaveAttribute("href", "/console/visits/a-1");
    expect(within(other!).getByText("No reason recorded")).toBeInTheDocument();
    // Time off took five patients' times: no one visit to open.
    expect(away).toHaveTextContent("5 patients need a new time");
    expect(within(away!).queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next week" })).toBeDisabled();
  });

  it("says when the week could not be read", async () => {
    instead = { "/audit/changes": new Error("down") };
    renderLog(MANAGER, "/console/audit");
    expect(await screen.findByText("The week could not be loaded")).toBeInTheDocument();
  });

  it("is in the navigation for a unit manager", async () => {
    renderLog();
    const links = await screen.findAllByRole("link", { name: "Audit log" });
    for (const link of links) expect(link).toHaveAttribute("aria-current", "page");
  });

  it("is not offered to the front desk", async () => {
    renderLog(DESK);
    expect(screen.queryByRole("link", { name: "Audit log" })).not.toBeInTheDocument();
    expect(asked.some((p) => p.startsWith("/audit"))).toBe(false);
  });
});

describe("how an entry reads", () => {
  it("has words for every action the overview knows", () => {
    for (const action of Object.keys(ACTION_LABEL)) expect(en.did).toHaveProperty(actionKey(action));
  });

  it("groups by the hospital's day, not the clock's in London", () => {
    const at = (occurredAt: string) => ({ ...ENTRIES[0], occurredAt }) as AuditEntry;
    expect(byDay([at("2026-09-27T23:30:00Z"), at("2026-09-27T12:00:00Z")]).map((d) => d.day)).toEqual(["2026-09-28", "2026-09-27"]);
  });

  it("never names a patient", () => {
    expect(subjectName({ subjectType: "PATIENT", subjectId: "pp-1" }, { clinics: [], clinicians: [], types: [] })).toBeNull();
  });
});
