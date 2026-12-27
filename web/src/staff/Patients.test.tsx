import { configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { ApiError, type Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import deskNotice from "../i18n/locales/en/deskNotice.json";
import { staffRoutes } from "./routes";

// The first render of the console is slow when the whole suite runs at once.
configure({ asyncUtilTimeout: 5000 });

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  // Whole lists are read through apiAll, which calls api from inside its module; route it to the stub.
  apiAll: (path: string) => api(path),
}));

const me = (role: string, clinicId: string | null = "c-akwa") =>
  ({
    personId: "p-1",
    givenName: "Sandrine",
    familyName: "Eyenga",
    tenantId: "t-1",
    roles: [role],
    patientProfileId: null,
    staffId: "s-1",
    clinicId,
  }) as unknown as Me;
const ADMIN = me("TENANT_ADMIN", null);

const AMINA = {
  patientProfileId: "pp-1",
  givenName: "Amina",
  familyName: "Ngo",
  phoneE164: "+12025550100",
  patientNumber: "DEM-000120",
  dateOfBirth: "1990-01-03",
  deletionPurgeAt: null as string | null,
};
const BRICE = { ...AMINA, patientProfileId: "pp-2", givenName: "Brice", familyName: "Tagne", patientNumber: "DEM-000133" };
const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString();

const VISIT = {
  appointmentId: "a-1",
  patientProfileId: "pp-1",
  clinicianProfileId: "d-1",
  clinicId: "c-akwa",
  state: "BOOKED",
  startAt: inDays(2),
  endAt: inDays(2.02),
  channel: "ONLINE",
};

let register: (typeof AMINA)[];
let visits: unknown[];
const sent = vi.fn();

function answer(extra: (path: string, init?: { method?: string; json?: unknown }) => unknown = () => undefined) {
  api.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
    const own = extra(path, init);
    if (own !== undefined) return own;
    if (init?.method) {
      sent(init.method, path, init.json);
      if (path === "/patients") return { ...AMINA, ...(init.json as object), patientProfileId: "pp-9", patientNumber: "DEM-000301" };
      return { purgeAt: inDays(30) };
    }
    if (path === "/clinicians")
      return { clinicians: [{ clinicianProfileId: "d-1", givenName: "Esther", familyName: "Mbarga", clinicId: "c-akwa" }] };
    if (path === "/clinics") return { clinics: [{ clinicId: "c-akwa", name: "Medical Unit" }] };
    if (path === "/appointment-types") return { appointmentTypes: [] };
    if (path.startsWith("/patients?")) {
      const q = (new URL(path, "http://x").searchParams.get("q") ?? "").toLowerCase();
      return { results: register.filter((p) => `${p.givenName} ${p.familyName}`.toLowerCase().includes(q)) };
    }
    if (path.startsWith("/patients/"))
      return {
        ...AMINA,
        ...(path.endsWith("pp-9") ? { givenName: "Ruth", familyName: "Abena", patientNumber: "DEM-000301" } : {}),
        email: null,
        preferredLanguage: "en",
        hasAccount: true,
        phoneVerified: true,
        emailVerified: false,
        source: "DESK",
        createdAt: inDays(-9),
        visitScope: "clinic",
        appointments: visits,
      };
    throw new Error(`unexpected ${path}`);
  });
}

function open(who: Me, at = "/console/patients") {
  const session = { state: { status: "signed-in", me: who, audience: "staff" }, refresh: vi.fn(), signOut: vi.fn() };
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
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  register = [AMINA, BRICE];
  visits = [VISIT];
  answer();
});

describe("Patients", () => {
  it("lists the register, each patient leading to their record", async () => {
    open(me("RECEPTIONIST"));
    const card = await screen.findByRole("link", { name: /Amina Ngo/ });
    expect(card).toHaveAttribute("href", "/console/patients/pp-1");
    expect(card).toHaveTextContent("DEM-000120");
    expect(card).toHaveTextContent("+1 202 555 0100");
  });

  it("searches on the server, from two letters", async () => {
    const user = open(me("RECEPTIONIST"));
    await screen.findByRole("link", { name: /Amina Ngo/ });
    const search = screen.getByRole("combobox", { name: "Name, mobile or patient number" });
    await user.type(search, "T");
    expect(await screen.findByText("Type one more letter")).toBeInTheDocument();
    await user.type(search, "agne");
    await waitFor(() => expect(screen.queryByRole("link", { name: /Amina Ngo/ })).not.toBeInTheDocument());
    expect(await screen.findByRole("link", { name: /Brice Tagne/ })).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith("/patients?q=Tagne&sort=date_desc");
  });

  it("offers to register someone the search does not find", async () => {
    const user = open(me("RECEPTIONIST"));
    await screen.findByRole("link", { name: /Amina Ngo/ });
    await user.type(screen.getByRole("combobox"), "Ruth Abena");
    expect(await screen.findByText("Nobody matches “Ruth Abena”")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add as a new patient" }));
    const sheet = screen.getByRole("dialog", { name: "New patient" });
    expect(within(sheet).getByLabelText("Given name")).toHaveValue("Ruth");
    expect(within(sheet).getByLabelText("Family name")).toHaveValue("Abena");
  });

  it("says what a new hospital's register will hold, and how to start it", async () => {
    register = [];
    open(ADMIN);
    expect(await screen.findByText("Patients will be listed here")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import from Excel" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("says when the register could not be read, and tries again", async () => {
    let down = true;
    answer((path) => {
      if (down && path.startsWith("/patients?")) throw new ApiError(500, "down");
    });
    const user = open(me("RECEPTIONIST"));
    expect(await screen.findByText("The register could not be loaded")).toBeInTheDocument();
    down = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /Amina Ngo/ })).toBeInTheDocument();
  });

  it("keeps deleting and importing to the administrator", async () => {
    open(me("RECEPTIONIST"));
    await screen.findByRole("link", { name: /Amina Ngo/ });
    expect(screen.queryByRole("button", { name: "Select" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Import/ })).not.toBeInTheDocument();
  });

  it("deletes the patients an administrator chooses", async () => {
    const user = open(ADMIN);
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Brice Tagne" }));
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Delete 1 account" }));
    expect(await screen.findByText("1 account deleted. Upcoming visits were cancelled.")).toBeInTheDocument();
    expect(sent.mock.calls).toEqual([["DELETE", "/admin/patients/pp-2", undefined]]);
  });

  it("shows an administrator who is being deleted, and restores them", async () => {
    register = [AMINA, { ...BRICE, deletionPurgeAt: inDays(11.5) }];
    const user = open(ADMIN);
    await user.click(await screen.findByRole("button", { name: /^Being deleted/ }));
    expect(screen.queryByRole("link", { name: /Amina Ngo/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Brice Tagne/ })).toHaveTextContent("Erased in 12 days");
    await user.click(screen.getByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Brice Tagne" }));
    await user.click(screen.getByRole("button", { name: "Restore" }));
    await user.click(within(screen.getByRole("dialog", { name: "Restore 1 patient?" })).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(sent).toHaveBeenCalledWith("POST", "/admin/patients/pp-2/restore", undefined));
  });
});

describe("A new patient", () => {
  async function form(who = me("RECEPTIONIST")) {
    const user = open(who);
    await user.click(await screen.findByRole("button", { name: "New patient" }));
    return { user, sheet: screen.getByRole("dialog", { name: "New patient" }) };
  }
  const fill = async (user: ReturnType<typeof userEvent.setup>, sheet: HTMLElement) => {
    await user.type(within(sheet).getByLabelText("Given name"), "Ruth");
    await user.type(within(sheet).getByLabelText("Family name"), "Abena");
    await user.type(within(sheet).getByLabelText("Mobile number"), "+12025550177");
  };

  /** On to the privacy notice, and what they said to it. */
  const next = (user: ReturnType<typeof userEvent.setup>, sheet: HTMLElement) =>
    user.click(within(sheet).getByRole("button", { name: "Next" }));
  const reading = () => screen.findByRole("dialog", { name: "Read aloud to Ruth" });
  const NEW = { givenName: "Ruth", familyName: "Abena", phoneE164: "+12025550177" };

  it("says what is missing, and stops as each is put right", async () => {
    const { user, sheet } = await form();
    expect(sheet).not.toHaveTextContent("Enter their given name.");
    await user.click(within(sheet).getByRole("button", { name: "Next" }));
    expect(sheet).toHaveTextContent("Enter their given name.");
    expect(sheet).toHaveTextContent("Enter a mobile number");
    await user.type(within(sheet).getByLabelText("Given name"), "R");
    expect(sheet).not.toHaveTextContent("Enter their given name.");
    expect(sent).not.toHaveBeenCalled();
  });

  it("fr_bkg_07: is saved with a name and a mobile, and their record opens", async () => {
    const { user, sheet } = await form();
    await fill(user, sheet);
    await next(user, sheet);
    const notice = await reading();
    expect(sent.mock.calls).toEqual([["POST", "/patients", { checkOnly: true, ...NEW }]]);
    await user.click(within(notice).getByRole("radio", { name: "Yes" }));
    await user.click(within(notice).getByRole("button", { name: "Save only" }));
    expect(await screen.findByText("Ruth Abena is on the register as DEM-000301.")).toBeInTheDocument();
    expect(sent).toHaveBeenLastCalledWith("POST", "/patients", {
      privacyNotice: { answer: "AGREED", language: "en", version: deskNotice.version },
      ...NEW,
    });
  });

  it("fr_prv_01: is read the notice in the language they know, and has to be asked", async () => {
    const { user, sheet } = await form();
    await fill(user, sheet);
    await next(user, sheet);
    const notice = await reading();
    expect(notice).toHaveTextContent("They are stored in the United States, outside Cameroon.");
    await user.click(within(notice).getByRole("button", { name: "Français" }));
    expect(notice).toHaveTextContent("Êtes-vous d'accord ?");
    await user.click(within(notice).getByRole("button", { name: "Save only" }));
    expect(notice).toHaveTextContent("Choose what they said.");
    expect(sent).toHaveBeenCalledTimes(1);
    await user.click(within(notice).getByRole("radio", { name: "Yes" }));
    await user.click(within(notice).getByRole("button", { name: "Save only" }));
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
    expect(sent.mock.calls[1]![2]).toMatchObject({ privacyNotice: { language: "fr" } });
  });

  it("fr_prv_01: is not written down when they say no", async () => {
    const { user, sheet } = await form();
    await fill(user, sheet);
    await next(user, sheet);
    const notice = await reading();
    await user.click(within(notice).getByRole("radio", { name: "No" }));
    expect(notice).toHaveTextContent("Nothing about them is saved.");
    expect(within(notice).queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();
    await user.click(within(notice).getByRole("button", { name: "Close without saving" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("is saved without an answer when they cannot give one now, and can be corrected first", async () => {
    const { user, sheet } = await form();
    await fill(user, sheet);
    await next(user, sheet);
    await user.click(within(await reading()).getByRole("button", { name: "Change" }));
    const again = screen.getByRole("dialog", { name: "New patient" });
    expect(within(again).getByLabelText("Given name")).toHaveValue("Ruth");
    await next(user, again);
    const notice = await reading();
    await user.click(within(notice).getByRole("radio", { name: "Ask later" }));
    expect(notice).toHaveTextContent("Their record will say the notice is still to be read.");
    await user.click(within(notice).getByRole("button", { name: "Save only" }));
    await waitFor(() => expect(sent).toHaveBeenLastCalledWith("POST", "/patients", NEW));
  });

  it("fr_prv_02: is a child, so the notice is read to who came with them", async () => {
    answer((_path, init) => (init?.method === "POST" ? { clear: true, underAge: true } : undefined));
    const { user, sheet } = await form();
    await fill(user, sheet);
    await next(user, sheet);
    const notice = await screen.findByRole("dialog", { name: "Read aloud to whoever came with Ruth" });
    expect(notice).toHaveTextContent("Do you agree, as their parent or guardian?");
  });

  it("asks before two patients share a number", async () => {
    answer((_path, init) => {
      if (init?.method === "POST" && !(init.json as { sameNumberConfirmed?: boolean }).sameNumberConfirmed)
        throw new ApiError(409, "a patient already has that number", { patients: [AMINA] });
    });
    const { user, sheet } = await form();
    await fill(user, sheet);
    await next(user, sheet);
    expect(await within(sheet).findByText(/A patient already has this number/)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Next" })).toBeDisabled();
    await user.click(within(sheet).getByRole("checkbox"));
    await next(user, sheet);
    await waitFor(() => expect(sent).toHaveBeenCalledWith("POST", "/patients", expect.objectContaining({ sameNumberConfirmed: true })));
  });

  it("shows a patient of the same name and birth date before a second record is made", async () => {
    answer((_path, init) => {
      if (init?.method === "POST" && !(init.json as { samePersonConfirmed?: boolean }).samePersonConfirmed)
        throw new ApiError(409, "a patient with that name was born the same day", { rule: "SAME_PERSON", patients: [AMINA] });
    });
    const { user, sheet } = await form();
    await fill(user, sheet);
    await next(user, sheet);
    expect(await within(sheet).findByText(/A patient of this name was born the same day/)).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: /Amina Ngo/ })).toHaveAttribute("href", "/console/patients/pp-1");
    expect(within(sheet).getByRole("button", { name: "Next" })).toBeDisabled();
    await user.click(within(sheet).getByRole("checkbox", { name: "This is another person" }));
    await next(user, sheet);
    await waitFor(() => expect(sent).toHaveBeenCalledWith("POST", "/patients", expect.objectContaining({ samePersonConfirmed: true })));
  });
});

describe("A patient's record", () => {
  it("shows the desk their details and their unit's visits, and no way to delete", async () => {
    open(me("RECEPTIONIST"), "/console/patients/pp-1");
    expect(await screen.findByRole("heading", { name: "Amina Ngo" })).toBeInTheDocument();
    expect(screen.getByText("Visits in your unit")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /Dr Esther Mbarga/ })).toHaveAttribute("href", "/console/visits/a-1");
    expect(screen.getByRole("link", { name: "Book a visit" })).toHaveAttribute("href", "/console/book?patient=pp-1");
    expect(screen.queryByRole("button", { name: "Delete account" })).not.toBeInTheDocument();
  });

  it("says what will be there before the first visit", async () => {
    visits = [];
    open(me("RECEPTIONIST"), "/console/patients/pp-1");
    expect(await screen.findByText("Their visits will be listed here")).toBeInTheDocument();
  });

  it("lets an administrator delete the account, then restore it", async () => {
    const user = open(ADMIN, "/console/patients/pp-1");
    await user.click(await screen.findByRole("button", { name: "Delete account" }));
    const ask = screen.getByRole("alertdialog", { name: "Delete Amina Ngo's account?" });
    await user.click(within(ask).getByRole("button", { name: "Delete account" }));
    expect(await screen.findByText("Deleted. Erased in 30 days unless you restore it.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Restore account" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Restore account" }));
    expect(await screen.findByText("Account restored. They can sign in and book again.")).toBeInTheDocument();
    expect(sent.mock.calls.map(([method, path]) => `${method} ${path}`)).toEqual([
      "DELETE /admin/patients/pp-1",
      "POST /admin/patients/pp-1/restore",
    ]);
  });

  it("tells a record that does not exist from one that could not be read", async () => {
    answer((path) => {
      if (path === "/patients/gone") throw new ApiError(404, "no such patient");
      if (path === "/patients/down") throw new ApiError(500, "down");
    });
    open(ADMIN, "/console/patients/gone");
    expect(await screen.findByText("This patient is not on the register")).toBeInTheDocument();
    open(ADMIN, "/console/patients/down");
    expect(await screen.findByText("The record could not be loaded")).toBeInTheDocument();
  });
});
