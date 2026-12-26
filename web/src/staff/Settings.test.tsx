import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import settings from "../i18n/locales/en/settings.json";
import { KNOBS } from "./QueueRules";
import { staffRoutes } from "./routes";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  apiAll: (path: string) => api(path),
}));

const ADMIN = {
  personId: "p-admin",
  givenName: "Sandrine",
  familyName: "Eyenga",
  tenantId: "t-1",
  roles: ["TENANT_ADMIN"],
  patientProfileId: null,
  staffId: "s-admin",
  clinicId: null,
} as unknown as Me;

const MANAGER = { ...ADMIN, roles: ["CLINIC_MANAGER"], clinicId: "u-med" } as unknown as Me;

const OVERVIEW = {
  tenant: {
    tenantId: "t-1",
    name: "Demonstration Hospital",
    regionPackCode: "CM",
    gridUnitMinutes: 10,
    languages: ["en", "fr"],
    reminderLeadHours: 24,
    secondReminderHours: 0,
    queueMoveThresholdMinutes: 30,
    noShowStrikeThreshold: 0,
    noShowStrikeWindowDays: 180,
    qualityProgrammeEnabled: false,
    ratingAffectsFee: false,
    guardianConsent: "DESK_OR_GUARDIAN_ACCOUNT",
    smsSenderId: "ATRIA",
    smsDailyCapXaf: 5000,
    smsAfterPushMinutes: 3,
    queueHoldMinutes: 5,
    queueLateGraceMinutes: 15,
    queueMaxBypass: 1,
    queueInviteLeadMinutes: 10,
    queueInviteFanout: 2,
    queueInviteOpenMinutes: 30,
    queueEarlyCallInvites: "desk",
    emailSenderName: "Demonstration Hospital",
    firstAppointmentAt: "2026-09-19T08:12:40Z",
    regionPackLocked: true,
    lockReason: "Locked since the first appointment on 2026-09-19.",
  },
  regionPack: {
    code: "CM",
    currency: "XAF",
    dialCode: "+237",
    languages: ["fr", "en"],
    timezone: "Africa/Douala",
    allowsRatingFeeLink: false,
  },
  clinics: [
    {
      clinicId: "u-med",
      name: "Medical Unit",
      address: "Example Town",
      phone: "+237600000000",
      description: "Adult internal medicine.",
      services: ["Internal medicine"],
      openingHours: { "0": { start: "07:30", end: "15:30" } },
    },
  ],
  appointmentTypes: [
    {
      appointmentTypeId: "at-spec-first",
      code: "SPEC_FIRST",
      name: "First specialist consultation",
      serviceLine: "SPECIALIST",
      durationUnits: 3,
      bufferUnits: 1,
      bookableBy: "BOTH",
      minNoticeMinutes: 30,
      maxAdvanceDays: 60,
      cancellationWindowMinutes: 1440,
      feeBandId: "fb-specialist-first",
      clinicIds: null,
      active: true,
    },
  ],
  feeBands: [
    {
      feeBandId: "fb-specialist-first",
      practice: "Specialist, first visit",
      baseAmountMinor: 5000,
      scheduleReference: "",
      effectiveFrom: "2026-09-26",
    },
  ],
};

const sent: { path: string; init?: { method?: string; json?: unknown } }[] = [];

function respond() {
  sent.length = 0;
  api.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
    sent.push({ path, init });
    if (path === "/clinicians") return { clinicians: [] };
    if (path === "/clinics") return { clinics: OVERVIEW.clinics };
    if (path === "/appointment-types") return { appointmentTypes: [] };
    if (path.startsWith("/clinics/")) return { appointments: [], patients: {} };
    if (path === "/admin/settings" && !init?.method) return OVERVIEW;
    if (init?.method) return {};
    throw new Error(`unexpected ${path}`);
  });
}

function renderSettings(me: Me = ADMIN, at = "") {
  const session = { state: { status: "signed-in", me, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
  render(
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[`/console/settings${at}`]}>
          <Routes>
            {staffRoutes}
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>,
  );
}

const width = window.innerWidth;
const screenWidth = (px: number) => Object.defineProperty(window, "innerWidth", { value: px, configurable: true, writable: true });
const sections = () => screen.findByRole("navigation", { name: "Settings sections" });
const changesSent = () => sent.filter((s) => s.init?.method);

describe("Hospital settings", () => {
  beforeEach(respond);
  afterEach(() => screenWidth(width));

  it("shows the region pack locked and why (FR-TEN-07)", async () => {
    renderSettings();
    expect(await screen.findByText("Locked since the first appointment on 2026-09-19.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Calendar grid/ })).toBeDisabled();
  });

  it("says what each section holds before it is opened", async () => {
    renderSettings();
    const nav = await sections();
    expect(await within(nav).findByRole("link", { name: /Units\s*1 unit/ })).toHaveAttribute("href", "/console/settings?section=units");
    expect(within(nav).getByRole("link", { name: /Messages\s*Reminder 24 hours before a visit/ })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: /Visit types\s*1 offered/ })).toBeInTheDocument();
  });

  it("starts a phone from the list, and gives a section its own page with a way back", async () => {
    screenWidth(390);
    const user = userEvent.setup();
    renderSettings();
    await user.click(await screen.findByRole("link", { name: /Booking rules/ }));
    expect(screen.getByRole("heading", { name: "Booking rules" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Settings sections" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Back to Settings" }));
    expect(await sections()).toBeInTheDocument();
  });

  it("saves only what changed (FR-ADM-03)", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=rules");
    await user.click(await screen.findByRole("switch", { name: "Limit advance booking" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const patch = sent.find((s) => s.init?.method === "PATCH");
    expect(patch?.path).toBe("/admin/settings");
    expect(patch?.init?.json).toEqual({ noShowStrikeThreshold: expect.any(Number) });
  });

  it("keeps an unsaved change while another section is open, and undoes it", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=rules");
    await user.click(await screen.findByRole("switch", { name: "Limit advance booking" }));
    await user.click(within(await sections()).getByRole("link", { name: /Messages/ }));
    await user.click(screen.getByRole("switch", { name: "Second reminder" }));
    expect(screen.getByRole("form", { name: "2 unsaved changes" })).toBeInTheDocument();
    await user.click(within(await sections()).getByRole("link", { name: /Booking rules/ }));
    expect(screen.getByRole("switch", { name: "Limit advance booking" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("switch", { name: "Limit advance booking" })).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
    expect(changesSent()).toEqual([]);
  });

  it("keeps the change and says nothing was saved when the server refuses it", async () => {
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method) throw new Error("the sender name is too short");
      if (path === "/admin/settings") return OVERVIEW;
      return { clinicians: [], clinics: [], appointmentTypes: [] };
    });
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=rules");
    await user.click(await screen.findByRole("switch", { name: "Limit advance booking" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/The sender name is too short.*Nothing was changed\./)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Limit advance booking" })).toBeChecked();
  });

  it("sets the daily SMS budget and shows it once saved (ADR 0024)", async () => {
    let tenant: Record<string, unknown> = OVERVIEW.tenant;
    let reloaded = () => {};
    api.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
      if (path !== "/admin/settings") throw new Error(`unexpected ${path}`);
      if (!init?.method) {
        // The answer to the save's reload is held back, as a slow network would.
        if (tenant !== OVERVIEW.tenant) await new Promise<void>((resolve) => (reloaded = resolve));
        return { ...OVERVIEW, tenant };
      }
      sent.push({ path, init });
      tenant = { ...tenant, ...(init.json as object) };
      return tenant;
    });
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=messages");
    await user.click(await screen.findByRole("button", { name: "Daily SMS budget: 5,000 XAF" }));
    await user.click(await screen.findByText("20,000 XAF"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(sent.at(-1)?.init?.json).toEqual({ smsDailyCapXaf: 20000 });
    expect(await screen.findByText(/Settings saved/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Daily SMS budget: 20,000 XAF" })).toBeInTheDocument();
    reloaded();
    // The save bar is hidden once nothing is left to save.
    await waitFor(() => expect(screen.queryByRole("button", { name: /Save changes|Saving/ })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Daily SMS budget: 20,000 XAF" })).toBeInTheDocument();
  });

  it("changes every queue rule, and who sends invitations (ADR 0022)", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=queue");
    for (const { name } of KNOBS)
      expect(await screen.findByRole("button", { name: new RegExp(`^${settings.queue[name].title}`) })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Hold the doctor for a booked patient/ }));
    await user.click(await screen.findByRole("option", { name: "Do not hold" }));
    await user.click(screen.getByRole("button", { name: /^Who sends invitations/ }));
    await user.click(await screen.findByRole("option", { name: "Sent by themselves" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(changesSent()[0]?.init?.json).toEqual({ queueHoldMinutes: 0, queueEarlyCallInvites: "auto" });
  });

  it("never offers linking ratings to fees where the pack forbids it (FR-TEN-05)", async () => {
    renderSettings(ADMIN, "?section=rules");
    expect(await screen.findByRole("switch", { name: "Link ratings to fees" })).toBeDisabled();
  });

  it("changes a unit from the address, with its address and hours (FR-ADM-03)", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=units&edit=u-med");
    const dialog = await screen.findByRole("dialog", { name: "Medical Unit" });
    await user.clear(within(dialog).getByLabelText("Address"));
    // Refused from another part, it comes back to the field and says why.
    await user.click(within(dialog).getByRole("radio", { name: "Place" }));
    await user.click(within(dialog).getByRole("button", { name: "Save unit" }));
    expect(within(dialog).getByLabelText("Address")).toBeInvalid();
    expect(dialog).toHaveTextContent("A unit keeps an address once it has one");
    expect(changesSent()).toEqual([]);
    await user.type(within(dialog).getByLabelText("Address"), "Hill Road");
    await user.click(within(dialog).getByRole("radio", { name: "Hours" }));
    await user.click(within(dialog).getByRole("switch", { name: "Open on Tuesday" }));
    await user.click(within(dialog).getByRole("button", { name: "Save unit" }));
    const [saved] = changesSent();
    expect(saved).toMatchObject({ path: "/admin/clinics/u-med", init: { method: "PATCH" } });
    expect(saved?.init?.json).toMatchObject({
      name: "Medical Unit",
      address: "Hill Road",
      openingHours: { "0": { start: "07:30", end: "15:30" }, "1": { start: "07:30", end: "15:30" } },
    });
    // It shows "saved" for a moment first, which a loaded machine stretches.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), { timeout: 5000 });
  });

  it("asks for a new unit a part at a time, and sends nothing before the last", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=units&edit=new");
    const dialog = await screen.findByRole("dialog", { name: "Add a unit" });
    const next = () => user.click(within(dialog).getByRole("button", { name: "Next" }));
    await next();
    expect(dialog).toHaveTextContent("Give the unit a name");
    await user.type(within(dialog).getByLabelText("Name"), "Dental Unit");
    await next();
    expect(dialog).toHaveTextContent("Step 2 of 4");
    await user.type(within(dialog).getByLabelText("A service it offers"), "Scaling{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Dental Unit");
    await next();
    await next();
    await next();
    expect(changesSent()).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Add unit" }));
    expect(changesSent()[0]).toMatchObject({
      path: "/admin/clinics",
      init: { method: "POST", json: { name: "Dental Unit", services: ["Scaling"] } },
    });
  });

  it("asks before a unit is deleted, and says it cannot be undone", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=units");
    const unit = await screen.findByRole("button", { name: /Medical Unit/ });
    expect(screen.queryByRole("button", { name: /^Delete/ })).not.toBeInTheDocument();
    await user.click(unit);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete unit" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Medical Unit?" });
    expect(dialog).toHaveTextContent("This cannot be undone.");
    expect(changesSent()).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Delete unit" }));
    expect(changesSent()).toEqual([{ path: "/admin/clinics/u-med", init: { method: "DELETE" } }]);
  });

  it("lists visit types with their fee (FR-ADM-06)", async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.click(within(await sections()).getByRole("link", { name: /Visit types/ }));
    const list = screen.getByRole("list", { name: "Visit types" });
    expect(within(list).getByText("First specialist consultation")).toBeInTheDocument();
    expect(within(list).getByText("5,000 XAF")).toBeInTheDocument();
  });

  it("says so when no visit type is of the kind chosen, and shows them all again", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=types");
    await user.click(await screen.findByRole("button", { name: /^Procedure/ }));
    expect(screen.getByText("No Procedure visit types")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all visit types" }));
    expect(screen.getByText("First specialist consultation")).toBeInTheDocument();
  });

  it("saves a visit type with the fields it always sent", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=types&edit=at-spec-first");
    const dialog = await screen.findByRole("dialog", { name: "First specialist consultation" });
    await user.click(within(dialog).getByRole("radio", { name: "Booking" }));
    await user.click(within(dialog).getByRole("radio", { name: "Staff only" }));
    await user.click(within(dialog).getByRole("radio", { name: "Units" }));
    await user.click(within(dialog).getByRole("switch", { name: "Offered for booking" }));
    await user.click(within(dialog).getByRole("button", { name: "Save visit type" }));
    expect(changesSent()[0]).toEqual({
      path: "/admin/appointment-types/at-spec-first",
      init: {
        method: "PATCH",
        json: {
          name: "First specialist consultation",
          durationUnits: 3,
          bufferUnits: 1,
          bookableBy: "STAFF",
          feeBandId: "fb-specialist-first",
          clinicIds: null,
          minNoticeMinutes: 30,
          maxAdvanceDays: 60,
          cancellationWindowMinutes: 1440,
          active: false,
          intakeFormId: null,
        },
      },
    });
  });

  it("asks for a second look at an unusual fee, then saves it", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=fees");
    await user.click(await screen.findByRole("button", { name: "Change Specialist, first visit" }));
    const amount = await screen.findByLabelText("Amount in XAF");
    await user.clear(amount);
    await user.type(amount, "50000");
    expect(screen.getByText(/at least three times the 5,000 XAF/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save amount" }));
    expect(changesSent()[0]).toEqual({
      path: "/admin/fee-bands/fb-specialist-first",
      init: { method: "PUT", json: { practice: "Specialist, first visit", baseAmountMinor: 50000, scheduleReference: "" } },
    });
  });

  it("writes an intake form", async () => {
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=forms&edit=new");
    const dialog = await screen.findByRole("dialog", { name: "Add a form" });
    await user.click(within(dialog).getByRole("button", { name: "Add form" }));
    expect(dialog).toHaveTextContent("Give the form a name");
    expect(dialog).toHaveTextContent("Write the question");
    expect(changesSent()).toEqual([]);
    await user.type(within(dialog).getByLabelText("Name"), "Before surgery");
    await user.type(within(dialog).getByLabelText("Question"), "Any allergies?");
    await user.click(within(dialog).getByRole("button", { name: "Add form" }));
    expect(changesSent()[0]).toMatchObject({
      path: "/admin/intake-forms",
      init: {
        method: "POST",
        json: { name: "Before surgery", fields: [{ id: "anyAllergies", label: "Any allergies?", required: false }] },
      },
    });
  });

  it("shows every role's permissions read-only (FR-ADM-09)", async () => {
    screenWidth(1440);
    renderSettings(ADMIN, "?section=roles");
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("rowheader", { name: "Read the audit log" })).toBeInTheDocument();
    expect(within(table).queryByRole("button")).not.toBeInTheDocument();
    // Every permission is named in words, never by its code.
    expect(within(table).queryByText(/^[a-z_]+\.[a-z_]+$/)).not.toBeInTheDocument();
  });

  it("shows one role at a time where there is no room to compare", async () => {
    screenWidth(390);
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=roles");
    expect(await screen.findByText("Record arrival")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Administrator" }));
    expect(screen.queryByText("Record arrival")).not.toBeInTheDocument();
    expect(screen.getByText("Manage units")).toBeInTheDocument();
  });

  it("offers the first step in a new hospital, never a blank list", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/admin/settings") return { ...OVERVIEW, clinics: [], appointmentTypes: [], feeBands: [], intakeForms: [] };
      return { clinicians: [], clinics: [], appointmentTypes: [] };
    });
    const user = userEvent.setup();
    renderSettings(ADMIN, "?section=units");
    expect(await screen.findByText("No units yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add the first unit" })).toBeInTheDocument();
    for (const [section, words] of [
      ["Visit types", "No visit types yet"],
      ["Intake forms", "No intake forms yet"],
      ["Fees", "No fees yet"],
    ] as const) {
      await user.click(within(await sections()).getByRole("link", { name: new RegExp(section) }));
      expect(screen.getByText(words)).toBeInTheDocument();
    }
  });

  it("says when settings cannot be read, and tries again", async () => {
    let broken = true;
    api.mockImplementation(async (path: string) => {
      if (path === "/admin/settings" && broken) throw new Error("offline");
      return path === "/admin/settings" ? OVERVIEW : { clinicians: [], clinics: [], appointmentTypes: [] };
    });
    const user = userEvent.setup();
    renderSettings();
    expect(await screen.findByText("Settings could not be loaded")).toBeInTheDocument();
    broken = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Calendar grid/ })).toBeInTheDocument();
  });

  it("is an administrator's page only", async () => {
    renderSettings(MANAGER);
    expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
    expect(sent.some((s) => s.path === "/admin/settings")).toBe(false);
  });

  it("exposes the payment sandbox only when the API enables it", async () => {
    renderSettings();
    const nav = await sections();
    await within(nav).findByText("1 unit");
    expect(within(nav).queryByRole("link", { name: /Payment sandbox/ })).not.toBeInTheDocument();
  });

  it("creates a sandbox checkout and checks the same attempt", async () => {
    const checkoutUrl = "https://checkout.fapshi.com/payment/synthetic";
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === "/admin/settings") return { ...OVERVIEW, paymentSandboxEnabled: true };
      if (path.startsWith("/admin/payment-sandbox/")) {
        sent.push({ path, init });
        return { checkoutUrl, status: init?.method === "POST" ? "CREATED" : "SUCCESSFUL" };
      }
      return { clinicians: [], clinics: [], appointmentTypes: [] };
    });
    const user = userEvent.setup();
    renderSettings();
    const nav = await sections();
    await user.click(await within(nav).findByRole("link", { name: /Payment sandbox/ }));
    await user.click(screen.getByRole("button", { name: "Create test checkout" }));
    expect(await screen.findByRole("link", { name: "Open test checkout" })).toHaveAttribute("href", checkoutUrl);
    // Another section and back: the same attempt is still there to check.
    await user.click(within(nav).getByRole("link", { name: /^Hospital/ }));
    await user.click(within(nav).getByRole("link", { name: /Payment sandbox/ }));
    await user.click(screen.getByRole("button", { name: "Check status" }));
    expect(await screen.findByText("Payment simulated successfully")).toBeInTheDocument();
    expect(sent).toEqual([
      { path: sent[0]?.path, init: { method: "POST" } },
      { path: sent[0]?.path, init: undefined },
    ]);
  });
});
