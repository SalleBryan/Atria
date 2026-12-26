import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { App } from "../App";
import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import i18n from "../i18n";
import { LanguageProvider } from "../i18n/LanguageProvider";
import legal from "../i18n/locales/en/legal.json";
import { TENANT } from "../tenant";
import { CompleteProfile } from "./CompleteProfile";
import { CreateAccount } from "./CreateAccount";

const auth = vi.hoisted(() => ({ signUp: vi.fn(), signInWithRedirect: vi.fn() }));
vi.mock("aws-amplify/auth", () => auth);
vi.mock("../auth/config", () => ({ configureFor: vi.fn() }));

const SIGNED_OUT = { status: "signed-out" };
const PATIENT = { status: "signed-in", audience: "patient", me: { roles: ["PATIENT"] } };

async function open(path: string, state: unknown = SIGNED_OUT) {
  render(
    <SessionContext.Provider value={{ state, refresh: vi.fn(), signOut: vi.fn() } as never}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </SessionContext.Provider>,
  );
  // The page is a part of the app fetched on opening it.
  await screen.findByRole("heading", { level: 1 });
}

function form(element: React.ReactElement, path: string) {
  return render(
    <SessionContext.Provider value={{ state: SIGNED_OUT, refresh: vi.fn(), signOut: vi.fn() } as never}>
      <MemoryRouter initialEntries={["/before", path]}>
        <Routes>
          <Route path={path} element={<LanguageProvider>{element}</LanguageProvider>} />
          <Route path="*" element={<p>left the form</p>} />
        </Routes>
      </MemoryRouter>
    </SessionContext.Provider>,
  );
}

/** The last step of creating an account, where the terms are agreed to. */
async function toLastStep() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Given name"), "Amina");
  await user.type(screen.getByLabelText("Family name"), "Ngo");
  await user.type(screen.getByLabelText("Date of birth"), "02041990");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.type(await screen.findByLabelText("Email address"), "amina@example.com");
  await user.type(screen.getByLabelText("Mobile number"), "670000000");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByLabelText("Password");
  return user;
}

const agree = () => screen.getByRole("checkbox", { name: "I agree to the Atria terms and privacy notice." });
const consentLink = (name: string) => within(agree().closest("label")!).getByRole("link", { name });

afterEach(() => i18n.changeLanguage("en"));

describe("the public terms and privacy pages (FR-PRV-01)", () => {
  it.each([
    ["/terms", "Terms of use", SIGNED_OUT],
    ["/terms", "Terms of use", PATIENT],
    ["/privacy", "Privacy notice", SIGNED_OUT],
    ["/privacy", "Privacy notice", PATIENT],
  ])("open %s on their own as %s", async (path, title, state) => {
    await open(path, state);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    // Set just after the page is drawn, so on a busy machine the heading can be there first.
    await waitFor(() => expect(document.title).toContain(title));
  });

  it("say they are drafts, with a version and a date", async () => {
    await open("/privacy");
    expect(screen.getByRole("note")).toHaveTextContent(/draft.*review by .* and by a lawyer/i);
    expect(screen.getByText(/Draft version 0\.2, 25 December 2026/)).toBeInTheDocument();
  });

  it("mark every unsettled passage as one", async () => {
    await open("/privacy");
    const gaps = legal.privacy.sections.flatMap((s) => s.blocks as object[]).filter((b) => "gap" in b);
    expect(gaps.length).toBeGreaterThan(0);
    expect(screen.getAllByText("To be completed", { selector: "strong" })).toHaveLength(gaps.length);
  });

  it("switch from one to the other", async () => {
    await open("/terms");
    await userEvent.click(
      within(screen.getByRole("navigation", { name: "Terms and privacy" })).getByRole("link", { name: "Privacy notice" }),
    );
    expect(screen.getByRole("heading", { level: 1, name: "Privacy notice" })).toBeInTheDocument();
  });

  it("stay in English, and say so to a screen reader, where a translation is missing", async () => {
    await i18n.changeLanguage("fr");
    await open("/terms");
    expect(screen.getByRole("heading", { level: 1, name: "Terms of use" }).closest("[lang]")).toHaveAttribute("lang", "en");
    expect(screen.getByText(/25 December 2026/)).toBeInTheDocument();
    expect(screen.getByText(/qu'en anglais/)).toHaveAttribute("lang", "fr");
  });

  it("open the part a link asks for", async () => {
    await open("/privacy#rights");
    expect(document.getElementById("rights")).toHaveAttribute("open");
    expect(document.getElementById("children")).not.toHaveAttribute("open");
  });
});

describe("the text", () => {
  const text = JSON.stringify(legal);

  it("uses no em or en dashes and leaves no name unfilled", async () => {
    expect(text).not.toMatch(/[\u2013\u2014]/);
    await open("/terms");
    expect(document.body.textContent).toContain(TENANT.name);
    expect(document.body.textContent).not.toContain("{{");
  });

  it.each(["terms", "privacy"] as const)("gives each part of the %s its own address", (doc) => {
    const ids = legal[doc].sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("covers what FR-PRV-01 asks a patient to be shown", () => {
    const ids = legal.privacy.sections.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(["who", "why", "what", "others", "how-long", "abroad", "rights"]));
  });
});

describe("reading them from the sign-up form", () => {
  it.each([
    ["terms", "Terms of use"],
    ["privacy notice", "Privacy notice"],
  ])("opens the %s without ticking the box or losing what was typed", async (link, title) => {
    form(<CreateAccount />, "/create-account");
    const user = await toLastStep();
    await user.type(screen.getByLabelText("Password"), "Douala-Clinic-2026");

    await user.click(consentLink(link));
    const dialog = screen.getByRole("dialog", { name: title });
    expect(agree()).not.toBeChecked();

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveValue("Douala-Clinic-2026");
    expect(agree()).not.toBeChecked();
    await waitFor(() => expect(consentLink(link)).toHaveFocus());
  });

  it("leaves a ticked box ticked", async () => {
    form(<CreateAccount />, "/create-account");
    await toLastStep();
    await userEvent.click(agree());
    await userEvent.click(consentLink("terms"));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(agree()).toBeChecked();
  });

  it("switches documents and still closes in one step, back to the form", async () => {
    form(<CreateAccount />, "/create-account");
    await toLastStep();
    await userEvent.click(consentLink("terms"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: "Privacy notice" }));
    const dialog = screen.getByRole("dialog", { name: "Privacy notice" });
    // Two taps on Close must not go back twice, out of the form.
    await userEvent.dblClick(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("left the form")).not.toBeInTheDocument();
    expect(agree()).toBeInTheDocument();
  });

  it("works the same on the form that finishes a Google account", async () => {
    form(<CompleteProfile me={{ givenName: "Amina", missing: ["phone", "dateOfBirth", "terms"] } as unknown as Me} />, "/home");
    await userEvent.type(screen.getByLabelText("Mobile number"), "670000000");
    const typed = (screen.getByLabelText("Mobile number") as HTMLInputElement).value;
    await userEvent.click(consentLink("privacy notice"));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Privacy notice" })).getByRole("button", { name: "Done" }));
    expect(screen.getByLabelText("Mobile number")).toHaveValue(typed);
    expect(agree()).not.toBeChecked();
  });
});
