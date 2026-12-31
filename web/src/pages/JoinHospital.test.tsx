import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { ApiError } from "../api/client";
import { joining } from "../auth/joining";
import i18n from "../i18n";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { TENANT } from "../tenant";
import { JoinHospital } from "./JoinHospital";

const auth = vi.hoisted(() => ({ signUp: vi.fn(), signInWithRedirect: vi.fn(), signOut: vi.fn(), resendSignUpCode: vi.fn() }));
vi.mock("aws-amplify/auth", () => auth);
vi.mock("../auth/config", () => ({ configureFor: vi.fn() }));
const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({ ...(await original<object>()), api }));

const open = () =>
  render(
    <MemoryRouter initialEntries={["/join/K7XQM2PA"]}>
      <LanguageProvider>
        <Routes>
          <Route path="/join/:code" element={<JoinHospital />} />
          <Route path="*" element={<p>the front page</p>} />
        </Routes>
      </LanguageProvider>
    </MemoryRouter>,
  );

describe("JoinHospital", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    sessionStorage.clear();
    await i18n.changeLanguage("en");
  });

  it("names the hospital, and sends its code with the account", async () => {
    api.mockResolvedValue({ name: "Practice Hospital" });
    auth.signUp.mockResolvedValue({ isSignUpComplete: false, nextStep: { signUpStep: "CONFIRM_SIGN_UP" } });
    const user = userEvent.setup();
    const { unmount } = open();
    expect(await screen.findByText("Your account will be with Practice Hospital.")).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith("/hospitals/K7XQM2PA");
    // Google cannot carry the code, so it would put them in the wrong hospital.
    expect(screen.queryByRole("button", { name: /Google/ })).not.toBeInTheDocument();
    expect(TENANT.name).toBe("Practice Hospital");

    await user.type(screen.getByLabelText("Given name"), "Amina");
    await user.type(screen.getByLabelText("Family name"), "Ngo");
    await user.type(screen.getByLabelText("Date of birth"), "02/04/1990");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(await screen.findByLabelText("Email address"), "amina@example.com");
    await user.type(screen.getByLabelText("Mobile number"), "6 70 00 00 00");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(await screen.findByLabelText("Password"), "Douala-Clinic-2026");
    await user.type(screen.getByLabelText("Confirm password"), "Douala-Clinic-2026");
    await user.click(screen.getByLabelText("I agree to the Atria terms and privacy notice."));
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(auth.signUp.mock.calls[0]![0].options.userAttributes["custom:hospitalCode"]).toBe("K7XQM2PA");
    expect(joining.path()).toBe("/join/K7XQM2PA");
    unmount();
    expect(TENANT.name).not.toBe("Practice Hospital");
  });

  it("says when a link joins no hospital, and never signs up with the usual one", async () => {
    api.mockRejectedValue(new ApiError(404, "no hospital has that code"));
    open();
    expect(await screen.findByRole("heading", { name: "This link does not work" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Given name")).not.toBeInTheDocument();
    expect(joining.path()).toBe("/create-account");
    await userEvent.setup().click(screen.getByRole("button", { name: "Go to the front page" }));
    expect(screen.getByText("the front page")).toBeInTheDocument();
  });

  it("asks again when Atria could not be reached", async () => {
    api.mockRejectedValueOnce(new ApiError(0, "Atria could not be reached.")).mockResolvedValue({ name: "Practice Hospital" });
    open();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Given name")).toBeInTheDocument();
  });
});
