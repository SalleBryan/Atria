import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";

import { firstSignIn } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { cognitoError, renderAt as renderPage } from "../test/render";
import { StaffFirstSignIn } from "./StaffFirstSignIn";
import { StaffSignIn } from "./StaffSignIn";

const auth = vi.hoisted(() => ({ signIn: vi.fn(), signOut: vi.fn(), confirmSignIn: vi.fn() }));
const session = vi.hoisted(() => ({ refresh: vi.fn() }));
const config = vi.hoisted(() => ({ configureFor: vi.fn(), setStaffTrust: vi.fn(), TRUST_HOURS: 12 }));
vi.mock("aws-amplify/auth", () => auth);
vi.mock("../auth/config", () => config);
vi.mock("../auth/session", async (original) => ({
  ...(await original<typeof import("../auth/session")>()),
  useSession: () => session,
}));

const renderAt = (path: string, page: ReactElement, state?: unknown) =>
  renderPage(path, <LanguageProvider>{page}</LanguageProvider>, state);

const TEMPORARY = "Temporary-Pass-2026";

async function signInAs(email = "ruth@clinic.cm", password = TEMPORARY) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Work email or mobile"), email);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("StaffSignIn", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    firstSignIn.clear();
  });

  it("signs in through the staff client, which offers no Google", () => {
    renderAt("/staff/sign-in", <StaffSignIn />);
    expect(config.configureFor).toHaveBeenCalledWith("staff");
    expect(screen.queryByRole("button", { name: /Google/ })).not.toBeInTheDocument();
  });

  it("takes a new account to choose its own password, holding the temporary one in memory", async () => {
    auth.signIn.mockResolvedValue({
      isSignedIn: false,
      nextStep: { signInStep: "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED" },
    });
    renderAt("/staff/sign-in", <StaffSignIn />);
    await signInAs();
    expect(await screen.findByTestId("landed")).toHaveTextContent("/staff/first-sign-in");
    expect(firstSignIn.peek()).toEqual({ email: "ruth@clinic.cm", password: TEMPORARY });
    // Never through history state, where it would outlive the screen.
    expect(screen.getByTestId("landed")).toHaveTextContent("null");
  });

  it("opens the console for a staff account", async () => {
    auth.signIn.mockResolvedValue({ isSignedIn: true, nextStep: { signInStep: "DONE" } });
    session.refresh.mockResolvedValue({ status: "signed-in", me: { staffId: "s-1" } });
    renderAt("/staff/sign-in", <StaffSignIn />);
    await signInAs();
    expect(await screen.findByTestId("landed")).toHaveTextContent("/console");
  });

  it("turns a patient account away and ends its session", async () => {
    auth.signIn.mockResolvedValue({ isSignedIn: true, nextStep: { signInStep: "DONE" } });
    session.refresh.mockResolvedValue({ status: "signed-in", me: { staffId: null } });
    renderAt("/staff/sign-in", <StaffSignIn />);
    await signInAs();
    expect(await screen.findByRole("alert")).toHaveTextContent("That is a patient account.");
    expect(auth.signOut).toHaveBeenCalled();
  });

  it("does not say whether the email or the password was wrong", async () => {
    auth.signIn.mockRejectedValue(cognitoError("NotAuthorizedException"));
    renderAt("/staff/sign-in", <StaffSignIn />);
    await signInAs();
    expect(await screen.findByRole("alert")).toHaveTextContent("Those details do not match a staff account.");
  });

  it("points at what is missing instead of greying the button out", async () => {
    renderAt("/staff/sign-in", <StaffSignIn />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByText("Enter your work email or mobile")).toBeInTheDocument();
    expect(screen.getByText("Enter your password")).toBeInTheDocument();
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it("takes a mobile as it is written, and signs in with the full number", async () => {
    auth.signIn.mockRejectedValue(cognitoError("NotAuthorizedException"));
    renderAt("/staff/sign-in", <StaffSignIn />);
    await signInAs("670 00 00 00");
    expect(auth.signIn).toHaveBeenCalledWith({ username: "+237670000000", password: TEMPORARY });
  });

  it("sends somebody whose account was closed to their administrator, not the front desk", async () => {
    auth.signIn.mockRejectedValue(cognitoError("NotAuthorizedException", "User is disabled."));
    renderAt("/staff/sign-in", <StaffSignIn />);
    await signInAs();
    expect(await screen.findByRole("alert")).toHaveTextContent("Ask your administrator");
  });

  it("fills in the account from a password reset, and leads patients to their own page", () => {
    renderAt("/staff/sign-in", <StaffSignIn />, { email: "ruth@clinic.cm", notice: "Password changed." });
    expect(screen.getByLabelText("Work email or mobile")).toHaveValue("ruth@clinic.cm");
    expect(screen.getByText("Password changed.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Patient sign-in" })).toHaveAttribute("href", "/sign-in");
  });
});

describe("StaffFirstSignIn", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    firstSignIn.clear();
  });

  async function choose(password: string, confirm = password) {
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("New password"), password);
    await user.type(screen.getByLabelText("Confirm password"), confirm);
    return user;
  }

  it("starts again from sign-in when the temporary password is gone, as after a reload", () => {
    renderAt("/staff/first-sign-in", <StaffFirstSignIn />);
    expect(screen.getByTestId("landed")).toHaveTextContent("/staff/sign-in");
  });

  it("refuses the temporary password as the new one (ADR 0018)", async () => {
    firstSignIn.hold("ruth@clinic.cm", TEMPORARY);
    renderAt("/staff/first-sign-in", <StaffFirstSignIn />);
    const user = await choose(TEMPORARY);
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    const rule = screen.getByText("Not the temporary password you were sent").closest("li");
    expect(rule).not.toHaveClass("rule-met");
    expect(screen.getByText("Meet every rule below")).toBeInTheDocument();
    expect(auth.confirmSignIn).not.toHaveBeenCalled();
  });

  it("saves a new password that meets every rule, then opens the console", async () => {
    firstSignIn.hold("ruth@clinic.cm", TEMPORARY);
    auth.confirmSignIn.mockResolvedValue({ isSignedIn: true, nextStep: { signInStep: "DONE" } });
    session.refresh.mockResolvedValue({ status: "signed-in", me: { staffId: "s-1" } });
    renderAt("/staff/first-sign-in", <StaffFirstSignIn />);
    const user = await choose("Douala-Front-Desk-9");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(auth.confirmSignIn).toHaveBeenCalledWith({ challengeResponse: "Douala-Front-Desk-9" });
    expect(await screen.findByTestId("landed")).toHaveTextContent("/console");
    expect(firstSignIn.peek()).toBeNull();
  });

  it("waits for the two entries to match", async () => {
    firstSignIn.hold("ruth@clinic.cm", TEMPORARY);
    renderAt("/staff/first-sign-in", <StaffFirstSignIn />);
    const user = await choose("Douala-Front-Desk-9", "Douala-Front-Desk-8");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(screen.getByText("The two passwords do not match")).toBeInTheDocument();
    expect(auth.confirmSignIn).not.toHaveBeenCalled();
  });

  it("says the sign-in ran out when choosing took too long, instead of blaming the password", async () => {
    firstSignIn.hold("ruth@clinic.cm", TEMPORARY);
    auth.confirmSignIn.mockRejectedValue(cognitoError("NotAuthorizedException", "Invalid session for the user, session is expired."));
    renderAt("/staff/first-sign-in", <StaffFirstSignIn />);
    const user = await choose("Douala-Front-Desk-9");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByTestId("landed")).toHaveTextContent('/staff/sign-in {"email":"ruth@clinic.cm","late":true}');
  });
});

describe("Trust this workstation (FR-ACC-10)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is off unless ticked, and set before signing in", async () => {
    auth.signIn.mockResolvedValue({ isSignedIn: true, nextStep: { signInStep: "DONE" } });
    session.refresh.mockResolvedValue({ status: "signed-in", me: { staffId: "s-1" } });
    renderAt("/staff/sign-in", <StaffSignIn />);
    await userEvent.setup().click(screen.getByText("Trust device for 12 hours"));
    expect(screen.getByRole("status")).toHaveTextContent("Administrators are still signed out when the tab closes.");
    await signInAs();
    expect(config.setStaffTrust).toHaveBeenCalledWith(true);
    expect(config.setStaffTrust.mock.invocationCallOrder[0]!).toBeLessThan(auth.signIn.mock.invocationCallOrder[0]!);
  });

  it("is not trusted by default", async () => {
    auth.signIn.mockResolvedValue({ isSignedIn: true, nextStep: { signInStep: "DONE" } });
    session.refresh.mockResolvedValue({ status: "signed-in", me: { staffId: "s-1" } });
    renderAt("/staff/sign-in", <StaffSignIn />);
    await signInAs();
    expect(config.setStaffTrust).toHaveBeenCalledWith(false);
  });
});
