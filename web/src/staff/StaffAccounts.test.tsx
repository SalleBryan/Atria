import { cleanup, render, screen, within } from "@testing-library/react";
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
  // The screens read whole lists through apiAll, which calls api from inside its module; route it to the stub.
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

const LISTED = [
  {
    staffId: "s-admin",
    givenName: "Sandrine",
    familyName: "Eyenga",
    signInName: "s@x.cm",
    clinicId: null,
    roles: ["TENANT_ADMIN"],
    status: "ACTIVE",
    mustSetPassword: false,
  },
  {
    staffId: "s-desk",
    givenName: "Nadine",
    familyName: "Fotso",
    signInName: "n@x.cm",
    clinicId: "c-akwa",
    roles: ["RECEPTIONIST"],
    status: "ACTIVE",
    mustSetPassword: false,
  },
  {
    staffId: "s-doc",
    givenName: "Esther",
    familyName: "Mbarga",
    signInName: "e@x.cm",
    clinicId: "c-akwa",
    roles: ["CLINICIAN"],
    status: "ACTIVE",
    mustSetPassword: false,
  },
  {
    staffId: "s-new",
    givenName: "Kofi",
    familyName: "Ngassa",
    signInName: "+12025550163",
    clinicId: "c-akwa",
    roles: ["RECEPTIONIST"],
    status: "INVITED",
    mustSetPassword: true,
  },
  {
    staffId: "s-gone",
    givenName: "Joyce",
    familyName: "Ebolo",
    signInName: "j@x.cm",
    clinicId: "c-akwa",
    roles: ["RECEPTIONIST"],
    status: "SUSPENDED",
    mustSetPassword: false,
  },
];

const change = vi.fn((_path: string, _body: unknown): unknown => ({}));

const statusOf = (a: (typeof LISTED)[number]) => (a.status === "SUSPENDED" ? "suspended" : a.mustSetPassword ? "awaiting" : "active");

/** GET /admin/staff as the API answers it: searched, filtered, one page, with every account counted. */
function listing(path: string) {
  const ask = new URL(path, "http://x").searchParams;
  const q = (ask.get("q") ?? "").toLowerCase();
  const found = LISTED.filter(
    (a) =>
      (!q || `${a.givenName} ${a.familyName}`.toLowerCase().includes(q)) &&
      (!ask.get("status") || statusOf(a) === ask.get("status")) &&
      (!ask.get("role") || a.roles.includes(ask.get("role")!)),
  );
  const tally = (keys: string[]) => keys.reduce<Record<string, number>>((all, k) => ({ ...all, [k]: (all[k] ?? 0) + 1 }), {});
  return {
    count: found.length,
    total: LISTED.length,
    accounts: found.slice(0, Number(ask.get("limit") ?? 25)),
    nextCursor: null,
    facets: {
      roles: tally(LISTED.flatMap((a) => a.roles)),
      clinics: tally(LISTED.flatMap((a) => (a.clinicId ? [a.clinicId] : []))),
      status: tally(LISTED.map(statusOf)),
    },
  };
}

function respond(
  create: (body: unknown) => unknown = () => ({
    givenName: "Kofi",
    familyName: "Boateng",
    signInName: "+12025550177",
    temporaryPassword: "Tmp-abcd-efgh",
  }),
) {
  api.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
    if (path === "/clinicians") return { clinicians: [] };
    if (path === "/clinics") return { clinics: [{ clinicId: "c-akwa", name: "Medical Outpatient Unit" }] };
    if (path === "/appointment-types") return { appointmentTypes: [] };
    if (path.startsWith("/clinics/")) return { appointments: [], patients: {} };
    if (path === "/admin/staff" && init?.method === "POST") return create(init.json);
    if (path.startsWith("/admin/staff?")) return listing(path);
    if (path.endsWith("/roles") && init?.method === "PATCH") return change(path, init.json);
    if (path.endsWith("/visits")) return { count: 2, firstStartAt: "2027-01-05T08:00:00Z", lastStartAt: "2027-01-08T08:00:00Z" };
    if (/\/(suspend|reinstate|authenticator)$/.test(path) && init?.method === "POST") return change(path, undefined);
    throw new Error(`unexpected ${path}`);
  });
}

function renderAccounts(me: Me = ADMIN, at = "/console/staff") {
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

async function openForm() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Create staff account" }));
  return { user, sheet: screen.getByRole("dialog", { name: "Create staff account" }) };
}

type User = ReturnType<typeof userEvent.setup>;
const next = (user: User, sheet: HTMLElement) => user.click(within(sheet).getByRole("button", { name: "Next" }));

/** From the role, through who they are. */
async function person(user: User, sheet: HTMLElement) {
  await next(user, sheet);
  await user.type(within(sheet).getByRole("textbox", { name: "Given name" }), "Kofi");
  await user.type(within(sheet).getByRole("textbox", { name: "Family name" }), "Boateng");
  await user.type(within(sheet).getByRole("textbox", { name: "Mobile" }), "+1 202 555 0177");
}

async function unit(user: User, sheet: HTMLElement) {
  await next(user, sheet);
  await user.click(within(sheet).getByRole("button", { name: /^Unit:/ }));
  await user.click(screen.getByRole("option", { name: "Medical Outpatient Unit" }));
}

describe("Staff accounts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fr_acc_04: only an administrator reaches it", async () => {
    respond();
    renderAccounts({ ...ADMIN, roles: ["RECEPTIONIST"], clinicId: "c-akwa" } as Me);
    expect(await screen.findByRole("heading", { name: /^Today, / })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Staff accounts" })).not.toBeInTheDocument();
  });

  it("says what is missing before anything is sent", async () => {
    respond();
    renderAccounts();
    const { user, sheet } = await openForm();
    await next(user, sheet);
    await next(user, sheet);
    expect(sheet).toHaveTextContent("Enter their given name.");
    expect(sheet).toHaveTextContent("Step 2 of 3");
    await user.type(within(sheet).getByRole("textbox", { name: "Given name" }), "Kofi");
    expect(sheet).not.toHaveTextContent("Enter their given name.");
    await user.type(within(sheet).getByRole("textbox", { name: "Family name" }), "Boateng");
    await user.type(within(sheet).getByRole("textbox", { name: "Mobile" }), "+1 202 555 0177");
    await next(user, sheet);
    await user.click(within(sheet).getByRole("button", { name: "Create account" }));
    expect(sheet).toHaveTextContent("Choose the unit they work in.");
    expect(api).not.toHaveBeenCalledWith("/admin/staff", expect.anything());
  });

  it("fr_acc_04: creates a receptionist at a clinic, and shows the password once", async () => {
    const create = vi.fn(() => ({
      givenName: "Kofi",
      familyName: "Boateng",
      signInName: "+12025550177",
      temporaryPassword: "Tmp-abcd-efgh",
    }));
    respond(create);
    renderAccounts();
    const { user, sheet } = await openForm();
    await person(user, sheet);
    await unit(user, sheet);
    await user.click(within(sheet).getByRole("button", { name: "Create account" }));
    expect(create).toHaveBeenCalledWith({
      givenName: "Kofi",
      familyName: "Boateng",
      phoneE164: "+12025550177",
      roles: ["RECEPTIONIST"],
      clinicId: "c-akwa",
    });
    const done = await screen.findByRole("dialog", { name: "Account created for Kofi Boateng" });
    expect(done).toHaveTextContent("Tmp-abcd-efgh");
    expect(done).toHaveTextContent("only time the password is shown");
  });

  it("asks a clinician's roll details, and sends them", async () => {
    const create = vi.fn(() => ({ signInName: "+12025550177", temporaryPassword: "Tmp-1" }));
    respond(create);
    renderAccounts();
    const { user, sheet } = await openForm();
    await user.click(within(sheet).getByRole("radio", { name: "Clinician" }));
    await person(user, sheet);
    await unit(user, sheet);
    await user.click(within(sheet).getByRole("button", { name: "Create account" }));
    expect(sheet).toHaveTextContent("Enter their specialty.");
    expect(sheet).toHaveTextContent("Choose at least one language they consult in.");
    await user.type(within(sheet).getByRole("textbox", { name: "Specialty" }), "Paediatrics");
    await user.type(within(sheet).getByRole("textbox", { name: "Year on the Order's roll" }), "2012");
    await user.type(within(sheet).getByRole("textbox", { name: "Ordre number" }), "CM-ONMC-00123");
    await user.click(within(sheet).getByRole("button", { name: "French" }));
    await user.click(within(sheet).getByRole("button", { name: "Create account" }));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        roles: ["CLINICIAN"],
        specialty: "Paediatrics",
        registrationYear: 2012,
        ordreNumber: "CM-ONMC-00123",
        languages: ["fr"],
      }),
    );
  });

  it("an administrator needs an email and no clinic", async () => {
    const create = vi.fn(() => ({ signInName: "a@b.cm", temporaryPassword: "Tmp-1" }));
    respond(create);
    renderAccounts();
    const { user, sheet } = await openForm();
    await user.click(within(sheet).getByRole("radio", { name: "Administrator" }));
    expect(sheet).toHaveTextContent("Step 1 of 2");
    await person(user, sheet);
    await user.click(within(sheet).getByRole("button", { name: "Create account" }));
    expect(sheet).toHaveTextContent("An administrator signs in with an email address.");
    await user.type(within(sheet).getByRole("textbox", { name: "Work email" }), "a@b.cm");
    await user.click(within(sheet).getByRole("button", { name: "Create account" }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ roles: ["TENANT_ADMIN"], email: "a@b.cm" }));
    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ clinicId: expect.anything() }));
  });

  it("states what the role may do, from the permission matrix", async () => {
    respond();
    renderAccounts();
    const { user, sheet } = await openForm();
    const allowed = () => within(sheet).getByRole("list", { name: "What this role can do" });
    expect(allowed()).toHaveTextContent("Read what patients write before a visit: no");
    await user.click(within(sheet).getByRole("radio", { name: "Clinician" }));
    expect(allowed()).toHaveTextContent("Read what patients write before a visit: yes");
    expect(allowed()).toHaveTextContent("See their own calendar: yes");
  });

  it("says why nothing was created", async () => {
    respond(() => {
      throw new ApiError(409, "that phone number or email is already in use");
    });
    renderAccounts();
    const { user, sheet } = await openForm();
    await person(user, sheet);
    await unit(user, sheet);
    await user.click(within(sheet).getByRole("button", { name: "Create account" }));
    expect(
      await within(sheet).findByText("That phone number or email is already in use. Nothing was created. Check the details and try again."),
    ).toBeInTheDocument();
  });

  it("fr_acc_04: lists every account with its role, and how it stands when not active", async () => {
    respond();
    renderAccounts();
    const list = await screen.findByRole("list", { name: "Staff accounts" });
    const [joyce, kofi, nadine, sandrine] = ["Joyce Ebolo", "Kofi Ngassa", "Nadine Fotso", "Sandrine Eyenga"].map(
      (name) => within(list).getByText(name).closest("li") as HTMLElement,
    );
    expect(screen.getByText("5 accounts")).toBeInTheDocument();
    expect(sandrine).toHaveTextContent("Administrator · Every unit");
    expect(sandrine).toHaveTextContent("You");
    expect(kofi).toHaveTextContent("Not signed in yet");
    expect(joyce).toHaveTextContent("Suspended");
    expect(nadine).toHaveTextContent("Receptionist · Medical Outpatient Unit");
    expect(nadine).not.toHaveTextContent("Active");
  });

  it("nfr_perf_04: asks for one page at a time, and searches on the server", async () => {
    respond();
    renderAccounts();
    await screen.findByText("Nadine Fotso");
    expect(api).toHaveBeenCalledWith("/admin/staff?limit=50");
    await userEvent.setup().type(screen.getByRole("combobox", { name: "Name, email, mobile or role" }), "kofi");
    expect(await screen.findByText("1 of 5 accounts")).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith("/admin/staff?limit=50&q=kofi");
  });

  it("filters to those who have not signed in yet", async () => {
    respond();
    renderAccounts();
    await screen.findByText("Nadine Fotso");
    await userEvent.setup().click(screen.getByRole("button", { name: /^Not signed in yet/ }));
    expect(await screen.findByText("1 of 5 accounts")).toBeInTheDocument();
    expect(screen.getByText("Kofi Ngassa")).toBeInTheDocument();
    expect(screen.queryByText("Nadine Fotso")).not.toBeInTheDocument();
  });

  it("opens from the dashboard's links: the form, and those still to sign in", async () => {
    respond();
    renderAccounts(ADMIN, "/console/staff?create=1");
    expect(await screen.findByRole("dialog", { name: "Create staff account" })).toBeInTheDocument();
    cleanup();
    renderAccounts(ADMIN, "/console/staff?status=awaiting");
    expect(await screen.findByText("Kofi Ngassa")).toBeInTheDocument();
    expect(api).toHaveBeenLastCalledWith("/admin/staff?limit=50&status=awaiting");
  });

  it("says what will be here when only the administrator is", async () => {
    respond();
    const only = { ...listing("/admin/staff?limit=1&role=TENANT_ADMIN"), total: 1 };
    const others = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: unknown) => (path.startsWith("/admin/staff?") ? only : others(path, init)));
    renderAccounts();
    expect(await screen.findByText("Your colleagues will be listed here")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("says what each empty list means, and leads back to everyone", async () => {
    respond();
    renderAccounts(ADMIN, "/console/staff?status=deleted");
    expect(await screen.findByText("No account is being deleted")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Show every account" }));
    expect(await screen.findByText("Nadine Fotso")).toBeInTheDocument();
    await user.type(screen.getByRole("combobox"), "nobody");
    expect(await screen.findByText("No account matches “nobody”", {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it("says when the accounts could not be read, and tries again", async () => {
    respond();
    const working = api.getMockImplementation()!;
    let down = true;
    api.mockImplementation(async (path: string, init?: unknown) => {
      if (down && path.startsWith("/admin/staff?")) throw new ApiError(500, "down");
      return working(path, init);
    });
    renderAccounts();
    expect(await screen.findByText("The accounts could not be loaded")).toBeInTheDocument();
    down = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nadine Fotso")).toBeInTheDocument();
  });

  it("gives the chosen accounts new passwords, shown once each", async () => {
    respond();
    const others = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: unknown) =>
      path.endsWith("/temporary-password")
        ? { signInName: path.includes("s-new") ? "k@x.cm" : "n@x.cm", temporaryPassword: "Tmp-once", email: null, phoneE164: null }
        : others(path, init),
    );
    renderAccounts();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Select" }));
    expect(screen.getByRole("checkbox", { name: "Select Sandrine Eyenga" })).toBeDisabled();
    for (const name of ["Nadine Fotso", "Kofi Ngassa", "Joyce Ebolo"])
      await user.click(screen.getByRole("checkbox", { name: `Select ${name}` }));
    await user.click(screen.getByRole("button", { name: "New passwords" }));
    // Joyce is suspended, so none is given there.
    await user.click(within(screen.getByRole("dialog", { name: /for 2 accounts/ })).getByRole("button", { name: "Issue passwords" }));
    expect(await screen.findAllByText("Tmp-once")).toHaveLength(2);
  });

  it("fr_acc_18: moves the front desk to unit manager, from the next sign-in", async () => {
    respond();
    renderAccounts();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Actions for Nadine Fotso" }));
    await user.click(screen.getByRole("menuitem", { name: "Change role" }));
    const dialog = screen.getByRole("dialog", { name: "Change Nadine Fotso's role" });
    await user.click(within(dialog).getByRole("radio", { name: /Unit manager/ }));
    await user.click(within(dialog).getByRole("button", { name: "Change role" }));
    expect(change).toHaveBeenCalledWith("/admin/staff/s-desk/roles", { roles: ["CLINIC_MANAGER"] });
    expect(await screen.findByText(/becomes unit manager at their next sign-in/)).toBeInTheDocument();
  });

  it("sends a clinician's change of role to a new account instead", async () => {
    respond();
    renderAccounts();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Actions for Esther Mbarga" }));
    await user.click(screen.getByRole("menuitem", { name: "Change role" }));
    const dialog = screen.getByRole("dialog", { name: "Change Esther Mbarga's role" });
    expect(dialog).toHaveTextContent("Create a new account for the new role, then suspend this one.");
    expect(within(dialog).queryByRole("button", { name: "Change role" })).not.toBeInTheDocument();
  });

  it("suspends an account", async () => {
    respond();
    renderAccounts();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Actions for Kofi Ngassa" }));
    await user.click(screen.getByRole("menuitem", { name: "Suspend" }));
    await user.click(within(screen.getByRole("dialog", { name: "Suspend Kofi Ngassa?" })).getByRole("button", { name: "Suspend" }));
    expect(change).toHaveBeenCalledWith("/admin/staff/s-new/suspend", undefined);
  });

  it("says which visits are still booked with a clinician before suspending or deleting them", async () => {
    respond();
    renderAccounts();
    const user = userEvent.setup();
    for (const [act, role] of [
      ["Suspend", "dialog"],
      ["Delete", "alertdialog"],
    ] as const) {
      await user.click(await screen.findByRole("button", { name: "Actions for Esther Mbarga" }));
      await user.click(screen.getByRole("menuitem", { name: act }));
      const dialog = await screen.findByRole(role, { name: `${act} Esther Mbarga?` });
      expect(await within(dialog).findByText(/2 visits are still booked with them, the first on Tue 5 Jan/)).toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "Keep the account" }));
    }
    expect(change).not.toHaveBeenCalled();
  });

  it("says when an account could not be signed out", async () => {
    respond();
    change.mockReturnValueOnce({ sessionsEnded: false });
    renderAccounts();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Actions for Kofi Ngassa" }));
    await user.click(screen.getByRole("menuitem", { name: "Suspend" }));
    await user.click(within(screen.getByRole("dialog", { name: "Suspend Kofi Ngassa?" })).getByRole("button", { name: "Suspend" }));
    expect(await screen.findByText(/sign-in could not be ended/)).toBeInTheDocument();
  });

  it("says why the only administrator cannot be suspended", async () => {
    respond();
    change.mockRejectedValueOnce(new ApiError(409, "the last one", { rule: "LAST_ADMINISTRATOR" }));
    renderAccounts();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Actions for Kofi Ngassa" }));
    await user.click(screen.getByRole("menuitem", { name: "Suspend" }));
    const dialog = screen.getByRole("dialog", { name: "Suspend Kofi Ngassa?" });
    await user.click(within(dialog).getByRole("button", { name: "Suspend" }));
    expect(await within(dialog).findByText(/only administrator who can sign in.*Nothing was changed/)).toBeInTheDocument();
  });

  it("resets a colleague's authenticator (FR-ACC-11)", async () => {
    respond();
    renderAccounts();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Actions for Nadine Fotso" }));
    await user.click(screen.getByRole("menuitem", { name: "Reset authenticator" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Reset Nadine Fotso's authenticator?" })).getByRole("button", { name: "Reset" }),
    );
    expect(change).toHaveBeenCalledWith("/admin/staff/s-desk/authenticator", undefined);
    expect(await screen.findByText(/sets up a new authenticator/)).toBeInTheDocument();
  });

  it("takes a suspended account back, and leaves the administrator's own alone (FR-ADM-02)", async () => {
    respond();
    renderAccounts();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Actions for Joyce Ebolo" }));
    expect(screen.queryByRole("menuitem", { name: /^Suspend/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Reinstate" }));
    await user.click(within(screen.getByRole("dialog", { name: "Reinstate Joyce Ebolo?" })).getByRole("button", { name: "Reinstate" }));
    expect(change).toHaveBeenCalledWith("/admin/staff/s-gone/reinstate", undefined);
    expect(await screen.findByText("Joyce Ebolo can sign in again.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actions for Sandrine Eyenga" }));
    expect(screen.getByRole("menuitem", { name: /^Suspend/ })).toBeDisabled();
  });
});
