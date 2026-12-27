import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter, Routes } from "react-router-dom";

import { actFor, actingFor, sayWhoFor } from "../api/acting";
import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { patientRoutes } from "./routes";

vi.mock("aws-amplify/auth", () => ({ fetchAuthSession: async () => ({}) }));

const ME = {
  personId: "p-1",
  givenName: "Amina",
  familyName: "Ngo",
  email: "amina@example.com",
  phoneE164: "+12025550142",
  phoneVerified: true,
  roles: ["PATIENT"],
  patientProfileId: "pp-1",
  underAge: false,
  childrenCount: 1,
} as Me;
const JUNIOR = {
  patientProfileId: "pp-c",
  patientNumber: "RHB-000301",
  givenName: "Junior",
  familyName: "Ngo",
  dateOfBirth: "2015-05-03",
  relation: "PARENT",
  hasAccount: false,
  comesOfAgeOn: "2033-05-03",
  ofAge: false,
};

let children: Record<string, unknown>[];
let refuse: { status: number; rule: string } | null;
const sent: { method: string; path: string; for: string | null; body?: Record<string, unknown> }[] = [];

function answer(method: string, path: string): [number, unknown] {
  if (path === "/me/children" && method === "GET") return [200, { children, most: 10, ageOfMajority: 18 }];
  if (refuse && method !== "GET") return [refuse.status, { message: "no", detail: { rule: refuse.rule, visits: 2 } }];
  if (path === "/me/children") return [201, { ...JUNIOR, patientProfileId: "pp-new", givenName: "Samuel" }];
  if (path === "/me/guardian-code") return [201, { code: "K7QM-4XTP", until: "2026-12-28T08:00:00Z" }];
  if (method === "DELETE") return [200, { stopped: true }];
  if (path.startsWith("/patients/me/appointments")) return [200, { appointments: [] }];
  if (path === "/clinicians") return [200, { clinicians: [] }];
  if (path === "/clinics") return [200, { clinics: [] }];
  if (path === "/appointment-types") return [200, { appointmentTypes: [], gridUnitMinutes: 10 }];
  return [404, { message: "not here" }];
}

function App({ me, at }: { me: Me; at: string }) {
  const [now, setNow] = useState(me);
  const session = {
    state: { status: "signed-in", me: now, audience: "patient" },
    refresh: async () => setNow((m) => ({ ...m, childrenCount: 1 })),
    signOut: vi.fn(),
  };
  return (
    <SessionContext.Provider value={session as never}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>{patientRoutes}</Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>
  );
}

const show = (me: Partial<Me> = {}, at = "/account?section=children") => render(<App me={{ ...ME, ...me }} at={at} />);

beforeEach(() => {
  children = [JUNIOR];
  refuse = null;
  sent.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  actFor(null);
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = url.replace(/^\/api/, "");
    const method = init.method ?? "GET";
    sent.push({
      method,
      path,
      for: new Headers(init.headers).get("X-Atria-For"),
      body: init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : undefined,
    });
    const [status, body] = answer(method, path);
    return new Response(JSON.stringify(body), { status });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("who a request is for", () => {
  it("names the child on everything but the account itself", () => {
    actFor(JUNIOR);
    const said = (path: string) => {
      const headers = new Headers();
      sayWhoFor(headers, path);
      return headers.get("X-Atria-For");
    };
    expect(said("/appointments")).toBe("pp-c");
    expect(said("/patients/me/appointments?when=all")).toBe("pp-c");
    for (const own of ["/me", "/me/children", "/me?x=1"]) expect(said(own)).toBeNull();
    actFor(null);
    expect(said("/appointments")).toBeNull();
  });
});

describe("whose visits the pages show", () => {
  it("says nothing of it to somebody who looks after nobody, and does not ask", async () => {
    show({ childrenCount: 0 }, "/home");
    expect((await screen.findAllByRole("link", { name: /Home/ })).length).toBeGreaterThan(0);
    expect(screen.queryByText("Booking and visits for")).not.toBeInTheDocument();
    expect(sent.some((s) => s.path === "/me/children")).toBe(false);
  });

  it("reads the child's visits once they are chosen, and one's own again after", async () => {
    show({}, "/home");
    const user = userEvent.setup();
    const pick = async (name: string) => {
      await user.click(await screen.findByRole("button", { name: /^(Me|Junior)/ }));
      await user.click(screen.getByRole("menuitem", { name }));
    };
    await pick("Junior Ngo");
    await waitFor(() => expect(sent.at(-1)?.for).toBe("pp-c"));
    expect(sent.some((s) => s.path.startsWith("/patients/me/appointments") && s.for === "pp-c")).toBe(true);
    sent.length = 0;
    await pick("Me");
    await waitFor(() => expect(sent.some((s) => s.path.startsWith("/patients/me/appointments") && s.for === null)).toBe(true));
  });

  it("goes back to one's own when the child has come of age", async () => {
    children = [{ ...JUNIOR, ofAge: true }];
    actFor(JUNIOR);
    show({}, "/home");
    await waitFor(() => expect(actingFor()).toBeNull());
    expect(screen.queryByText("Booking and visits for")).not.toBeInTheDocument();
  });
});

describe("Children in Account", () => {
  it("offers to add a first child, and says what to do for one the hospital knows", async () => {
    show({ childrenCount: 0 });
    expect(await screen.findByText("Book for your child from your own account")).toBeInTheDocument();
    expect(screen.getByText(/Ask the front desk to link them/)).toBeInTheDocument();
  });

  it("says what is missing before it asks, then adds the child and offers to book", async () => {
    show({ childrenCount: 0 });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add a child" }));
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Add the child" }));
    for (const wrong of [/given name, without/, /family name, without/, /Enter their date/, /Say who you are/, /needed to add/])
      expect(within(sheet).getByText(wrong)).toBeInTheDocument();
    expect(sent.some((s) => s.method === "POST")).toBe(false);

    await user.type(within(sheet).getByLabelText("Child's given name"), "Samuel");
    await user.type(within(sheet).getByLabelText("Child's family name"), "Ngo");
    await user.type(within(sheet).getByLabelText("Child's date of birth"), "02042015");
    await user.click(within(sheet).getByRole("button", { name: /Who you are to them/ }));
    await user.click(screen.getByRole("option", { name: /parent/ }));
    await user.click(within(sheet).getByRole("checkbox"));
    await user.click(within(sheet).getByRole("button", { name: "Add the child" }));
    expect(await screen.findByText("Samuel is added")).toBeInTheDocument();
    expect(sent.find((s) => s.method === "POST")?.body).toEqual({
      relation: "PARENT",
      consent: true,
      givenName: "Samuel",
      familyName: "Ngo",
      dateOfBirth: "2015-04-02",
    });
    expect(screen.getByRole("button", { name: "Book for Samuel" })).toBeInTheDocument();
  });

  it("explains a code that does not work", async () => {
    refuse = { status: 404, rule: "CODE_WRONG" };
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add another child" }));
    const sheet = screen.getByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "Has an account" }));
    await user.type(within(sheet).getByLabelText("Their code"), "aaaa-bbbb");
    await user.click(within(sheet).getByRole("button", { name: /Who you are to them/ }));
    await user.click(screen.getByRole("option", { name: /relative/ }));
    await user.click(within(sheet).getByRole("checkbox"));
    await user.click(within(sheet).getByRole("button", { name: "Add the child" }));
    expect(await within(sheet).findByText(/That code does not work/)).toBeInTheDocument();
    expect(sent.find((s) => s.method === "POST")?.body).toEqual({ relation: "RELATIVE", consent: true, code: "AAAA-BBBB" });
  });

  it("does not let go of a child with visits to come", async () => {
    refuse = { status: 409, rule: "VISITS_AHEAD" };
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "More for Junior Ngo" }));
    await user.click(screen.getByRole("menuitem", { name: "Stop looking after" }));
    await user.click(screen.getByRole("button", { name: "Stop looking after" }));
    expect(await screen.findByText(/still have 2 visits to come/)).toBeInTheDocument();
  });

  it("keeps the name of a child who came of age, but not the way to their visits", async () => {
    children = [{ ...JUNIOR, ofAge: true }];
    show();
    const card = await screen.findByRole("article", { name: "Junior Ngo" });
    expect(within(card).getByText(/Now of age/)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /See the visits/ })).not.toBeInTheDocument();
  });
});

describe("somebody under age", () => {
  it("gets a code for their guardian", async () => {
    show({ underAge: true, guardian: null, childrenCount: 0 });
    await userEvent.setup().click(await screen.findByRole("button", { name: "Get a code" }));
    expect(await screen.findByText("K7QM-4XTP")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add a child" })).not.toBeInTheDocument();
  });

  it("reads who books for them once a guardian is linked", async () => {
    show({ underAge: true, guardian: { givenName: "Amina", familyName: "Ngo", relation: "PARENT" }, childrenCount: 0 });
    expect(await screen.findByText("Looks after your visits")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Get a code" })).not.toBeInTheDocument();
  });
});
