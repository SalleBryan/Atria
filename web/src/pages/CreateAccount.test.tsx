import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";

import i18n from "../i18n";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { cognitoError, renderAt as renderPage } from "../test/render";
import { CreateAccount } from "./CreateAccount";

const auth = vi.hoisted(() => ({ signUp: vi.fn(), signInWithRedirect: vi.fn(), signOut: vi.fn(), resendSignUpCode: vi.fn() }));
vi.mock("aws-amplify/auth", () => auth);
vi.mock("../auth/config", () => ({ configureFor: vi.fn() }));

const renderAt = (path: string, page: ReactElement, state?: unknown) =>
  renderPage(path, <LanguageProvider>{page}</LanguageProvider>, state);

const STEPS = [
  { "Given name": "Amina", "Family name": "Ngo", "Date of birth": "02/04/1990" },
  { "Email address": " amina@example.com ", "Mobile number": "6 70 00 00 00" },
  { Password: "Douala-Clinic-2026", "Confirm password": "Douala-Clinic-2026" },
];

/** Fills and submits each step in turn, up to and including `until`. */
async function fill(overrides: Record<string, string> = {}, until = 2) {
  const user = userEvent.setup();
  for (const [at, fields] of STEPS.slice(0, until + 1).entries()) {
    for (const [label, value] of Object.entries(fields)) {
      await user.type(await screen.findByLabelText(label), overrides[label] ?? value);
    }
    if (at === 2) await user.click(screen.getByLabelText("I agree to the Atria terms and privacy notice."));
    await user.click(screen.getByRole("button", { name: at === 2 ? "Create account" : "Continue" }));
  }
  return user;
}

describe("CreateAccount", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    await i18n.changeLanguage("en");
  });

  it("asks for a real date of birth, never an age, before going on", async () => {
    renderAt("/create-account", <CreateAccount />);
    await fill({ "Date of birth": "31/02/1990" }, 0);
    expect(screen.getByText(/Enter day, month and year/)).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
    expect(screen.queryByLabelText(/\bage\b/i)).not.toBeInTheDocument();
  });

  it("signs up with the attributes the post-confirmation trigger reads", async () => {
    auth.signUp.mockResolvedValue({ isSignUpComplete: false, nextStep: { signUpStep: "CONFIRM_SIGN_UP" } });
    renderAt("/create-account", <CreateAccount />);
    await fill();
    expect(auth.signUp).toHaveBeenCalledWith({
      username: "amina@example.com",
      password: "Douala-Clinic-2026",
      options: {
        autoSignIn: true,
        userAttributes: {
          email: "amina@example.com",
          phone_number: "+237670000000",
          given_name: "Amina",
          family_name: "Ngo",
          birthdate: "1990-04-02",
          locale: "en",
        },
      },
    });
    expect(await screen.findByTestId("landed")).toHaveTextContent('/verify-email {"email":"amina@example.com"}');
  });

  it("refuses a Cameroonian number that is not a mobile, before asking for a password", async () => {
    renderAt("/create-account", <CreateAccount />);
    await fill({ "Mobile number": "2 22 00 00 00" }, 1);
    expect(screen.getByText(/Enter a Cameroonian mobile number/)).toBeInTheDocument();
    expect(screen.getByText("Step 2 of 3")).toBeInTheDocument();
  });

  it("knows another country from the code typed, and sends the number in full", async () => {
    auth.signUp.mockResolvedValue({ isSignUpComplete: false, nextStep: { signUpStep: "CONFIRM_SIGN_UP" } });
    renderAt("/create-account", <CreateAccount />);
    await fill({ "Mobile number": "+233 24 555 0142" });
    expect(auth.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ userAttributes: expect.objectContaining({ phone_number: "+233245550142" }) }),
      }),
    );
  });

  it("shows which password rules are met, and refuses a weak one or a slip in the second", async () => {
    renderAt("/create-account", <CreateAccount />);
    await fill({ Password: "short", "Confirm password": "shorn" });
    expect(screen.getByText("Meet every rule below")).toBeInTheDocument();
    expect(screen.getByText("The two passwords do not match")).toBeInTheDocument();
    expect(screen.getByText("At least 12 characters").closest("li")).toHaveTextContent("not met yet");
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it("takes a taken email back to its field, with the rest kept", async () => {
    auth.signUp.mockRejectedValue(cognitoError("UsernameExistsException"));
    auth.resendSignUpCode.mockRejectedValue(cognitoError("InvalidParameterException"));
    renderAt("/create-account", <CreateAccount />);
    const user = await fill();
    expect(await screen.findByText(/An account already uses that email/)).toBeInTheDocument();
    const email = screen.getByLabelText("Email address");
    await waitFor(() => expect(email).toHaveFocus());
    expect(screen.getByLabelText("Mobile number")).toHaveValue("6 70 00 00 00");
    await user.type(email, "x");
    expect(screen.queryByText(/An account already uses that email/)).not.toBeInTheDocument();
  });

  it("sends a new code to a sign-up begun before and never finished, and carries on from there", async () => {
    auth.signUp.mockRejectedValue(cognitoError("UsernameExistsException"));
    auth.resendSignUpCode.mockResolvedValue({});
    renderAt("/create-account", <CreateAccount />);
    await fill();
    expect(await screen.findByTestId("landed")).toHaveTextContent(
      '/verify-email {"email":"amina@example.com","earlier":true,"resent":true}',
    );
  });

  it("needs the terms agreed, as a choice of its own", async () => {
    renderAt("/create-account", <CreateAccount />);
    const user = await fill({}, 1);
    expect(await screen.findByRole("checkbox")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByText("Agree to the terms to create an account")).toBeInTheDocument();
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it("goes back a step with what was typed still there", async () => {
    renderAt("/create-account", <CreateAccount />);
    const user = await fill({}, 0);
    await user.click(await screen.findByRole("button", { name: "Back to the step before" }));
    expect(await screen.findByLabelText("Given name")).toHaveValue("Amina");
  });

  it("starts at the beginning when a reload has emptied the form", () => {
    renderAt("/create-account", <CreateAccount />, { step: 2, pushed: true });
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
  });

  it("speaks the chosen language", async () => {
    localStorage.setItem("atria.language", "fr");
    renderAt("/create-account", <CreateAccount />);
    expect(await screen.findByRole("heading", { level: 1, name: "Créez votre compte" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Continuer" }));
    expect(screen.getByText("Saisissez votre prénom")).toBeInTheDocument();
  });
});
