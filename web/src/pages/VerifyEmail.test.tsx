import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";

import { LanguageProvider } from "../i18n/LanguageProvider";
import { cognitoError, renderAt as renderPage } from "../test/render";
import { CreateAccount } from "./CreateAccount";
import { draft } from "./signUpDraft";
import { VerifyEmail } from "./VerifyEmail";

const auth = vi.hoisted(() => ({ confirmSignUp: vi.fn(), autoSignIn: vi.fn(), resendSignUpCode: vi.fn(), signOut: vi.fn() }));
const session = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("aws-amplify/auth", () => auth);
vi.mock("../auth/config", () => ({ configureFor: vi.fn() }));
vi.mock("../auth/session", async () => ({ useSession: () => session, SessionContext: (await import("react")).createContext(null) }));
vi.mock("../api/client", async (original) => ({ ...(await original<object>()), api: vi.fn(() => Promise.resolve({})) }));

const EMAIL = { email: "amina@example.com" };

const renderAt = (path: string, page: ReactElement, state?: unknown) =>
  renderPage(path, <LanguageProvider>{page}</LanguageProvider>, state);

function pasteCode(code: string) {
  fireEvent.paste(screen.getByLabelText("Digit 1 of 6"), { clipboardData: { getData: () => code } });
}

describe("VerifyEmail", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends someone with no pending sign-up back to sign in", () => {
    renderAt("/verify-email", <VerifyEmail />);
    expect(screen.getByTestId("landed")).toHaveTextContent("/sign-in");
  });

  it("fills every box from a pasted code, and asks for a full one before checking it", async () => {
    renderAt("/verify-email", <VerifyEmail />, EMAIL);
    await userEvent.setup().click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter all six digits.");
    expect(auth.confirmSignUp).not.toHaveBeenCalled();
    pasteCode("41 92 85");
    expect(screen.getByLabelText("Digit 6 of 6")).toHaveValue("5");
  });

  it("keeps later digits in place when one in the middle is cleared", async () => {
    renderAt("/verify-email", <VerifyEmail />, EMAIL);
    pasteCode("419285");
    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Digit 3 of 6"));
    await user.keyboard("{Backspace}");
    expect(screen.getByLabelText("Digit 3 of 6")).toHaveValue("");
    expect(screen.getByLabelText("Digit 4 of 6")).toHaveValue("2");
  });

  it("signs a fresh sign-up straight in once the code is accepted", async () => {
    auth.confirmSignUp.mockResolvedValue({ nextStep: { signUpStep: "COMPLETE_AUTO_SIGN_IN" } });
    auth.autoSignIn.mockResolvedValue({ isSignedIn: true });
    session.refresh.mockResolvedValue({ status: "signed-in" });
    renderAt("/verify-email", <VerifyEmail />, EMAIL);
    pasteCode("419285");
    await userEvent.setup().click(screen.getByRole("button", { name: "Confirm" }));
    expect(auth.confirmSignUp).toHaveBeenCalledWith({ username: "amina@example.com", confirmationCode: "419285" });
    expect(await screen.findByTestId("landed")).toHaveTextContent("/home");
  });

  it("sends a confirmed account with no sign-up session to sign in", async () => {
    auth.confirmSignUp.mockResolvedValue({ nextStep: { signUpStep: "DONE" } });
    renderAt("/verify-email", <VerifyEmail />, EMAIL);
    pasteCode("419285");
    await userEvent.setup().click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByTestId("landed")).toHaveTextContent("Email confirmed. Sign in to continue.");
  });

  it("never shows an accepted code as wrong when signing in for them fails", async () => {
    auth.confirmSignUp.mockResolvedValue({ nextStep: { signUpStep: "COMPLETE_AUTO_SIGN_IN" } });
    auth.autoSignIn.mockRejectedValue(new Error("lost"));
    renderAt("/verify-email", <VerifyEmail />, EMAIL);
    pasteCode("419285");
    await userEvent.setup().click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByTestId("landed")).toHaveTextContent("Email confirmed. Sign in to continue.");
  });

  it("goes on when the first try had confirmed the account and its answer was lost", async () => {
    auth.confirmSignUp.mockRejectedValue(
      Object.assign(cognitoError("NotAuthorizedException"), { message: "User cannot be confirmed. Current status is CONFIRMED" }),
    );
    renderAt("/verify-email", <VerifyEmail />, EMAIL);
    pasteCode("419285");
    await userEvent.setup().click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByTestId("landed")).toHaveTextContent("/sign-in");
  });

  it("clears the boxes and explains a wrong code", async () => {
    auth.confirmSignUp.mockRejectedValue(cognitoError("CodeMismatchException"));
    renderAt("/verify-email", <VerifyEmail />, EMAIL);
    pasteCode("000000");
    await userEvent.setup().click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That code is not right.");
    expect(screen.getByLabelText("Digit 1 of 6")).toHaveValue("");
  });

  it("offers a new code at once to someone whose first one may be days old", () => {
    renderAt("/verify-email", <VerifyEmail />, { ...EMAIL, earlier: true });
    expect(screen.getByRole("button", { name: "Send a new code" })).toBeEnabled();
  });

  it("goes back to the email with everything else as it was, never the password", () => {
    draft.keep({
      givenName: "Amina",
      familyName: "Ngo",
      born: "02/04/1990",
      email: "amina@exmaple.com",
      phone: "670000000",
      country: "CM",
    });
    renderAt("/create-account", <CreateAccount />, { step: 1, again: true });
    expect(screen.getByLabelText("Email address")).toHaveValue("amina@exmaple.com");
    expect(screen.getByLabelText("Mobile number")).toHaveValue("6 70 00 00 00");
  });

  it("offers a new code only after the countdown", async () => {
    vi.useFakeTimers();
    try {
      renderAt("/verify-email", <VerifyEmail />, EMAIL);
      expect(screen.getByRole("button", { name: "New code in 1:00" })).toBeDisabled();
      for (let second = 0; second < 60; second += 1) {
        await act(async () => {
          vi.advanceTimersByTime(1000);
        });
      }
      expect(screen.getByRole("button", { name: "Send a new code" })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });
});
