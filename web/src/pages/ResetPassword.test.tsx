import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";

import { LanguageProvider } from "../i18n/LanguageProvider";
import { cognitoError, renderAt as renderPage } from "../test/render";
import { ResetPassword } from "./ResetPassword";

const auth = vi.hoisted(() => ({ resetPassword: vi.fn(), confirmResetPassword: vi.fn(), resendSignUpCode: vi.fn() }));
const config = vi.hoisted(() => ({ configureFor: vi.fn() }));
vi.mock("aws-amplify/auth", () => auth);
vi.mock("../auth/config", () => config);

const renderAt = (path: string, page: ReactElement, state?: unknown) =>
  renderPage(path, <LanguageProvider>{page}</LanguageProvider>, state);

const press = (user: User, name: string) => user.click(screen.getByRole("button", { name }));
type User = ReturnType<typeof userEvent.setup>;

async function requestCode(email = "amina@example.com", label = "Email address") {
  auth.resetPassword.mockResolvedValue({ nextStep: { resetPasswordStep: "CONFIRM_RESET_PASSWORD_WITH_CODE" } });
  const user = userEvent.setup();
  await user.clear(screen.getByLabelText(label));
  await user.type(screen.getByLabelText(label), email);
  await press(user, "Send the code");
  await screen.findByRole("heading", { name: "Enter the code" });
  return user;
}

const pasteCode = (code = "123456") => fireEvent.paste(screen.getByLabelText("Digit 1 of 6"), { clipboardData: { getData: () => code } });

async function toPassword(user: User) {
  pasteCode();
  await press(user, "Continue");
  await screen.findByRole("heading", { name: "Choose a new password" });
}

async function choose(user: User, password: string, confirm = password) {
  await user.type(screen.getByLabelText("New password"), password);
  await user.type(screen.getByLabelText("Confirm password"), confirm);
}

const GOOD = "Douala-Clinic-2026";

describe("ResetPassword", () => {
  beforeEach(() => vi.resetAllMocks());

  it("carries the email over from the sign-in screen", () => {
    renderAt("/reset-password", <ResetPassword />, { email: "amina@example.com" });
    expect(screen.getByLabelText("Email address")).toHaveValue("amina@example.com");
    expect(config.configureFor).toHaveBeenCalledWith("patient");
  });

  it("points at a missing or half-typed email instead of greying the button out", async () => {
    renderAt("/reset-password", <ResetPassword />);
    const user = userEvent.setup();
    await press(user, "Send the code");
    expect(screen.getByText("Enter your email address")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Email address"), "amina@");
    expect(screen.getByText("Enter a full email address, like name@example.com")).toBeInTheDocument();
    expect(auth.resetPassword).not.toHaveBeenCalled();
  });

  it("moves on without saying whether the address has an account", async () => {
    renderAt("/reset-password", <ResetPassword />);
    await requestCode("nobody@example.com");
    expect(auth.resetPassword).toHaveBeenCalledWith({ username: "nobody@example.com" });
    expect(screen.getByText(/^If/)).toHaveTextContent("If nobody@example.com has an account");
  });

  it("asks for all six digits before the password", async () => {
    renderAt("/reset-password", <ResetPassword />);
    const user = await requestCode();
    await press(user, "Continue");
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter all six digits.");
    expect(screen.getByRole("heading", { name: "Enter the code" })).toBeInTheDocument();
  });

  it("saves only when the rules are met and both entries match, then goes to sign in", async () => {
    auth.confirmResetPassword.mockResolvedValue(undefined);
    renderAt("/reset-password", <ResetPassword />);
    const user = await requestCode();
    await toPassword(user);
    await choose(user, GOOD, "Douala-Clinic-2025");
    await press(user, "Save new password");
    expect(screen.getByText("The two passwords do not match")).toBeInTheDocument();
    expect(auth.confirmResetPassword).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText("Confirm password"));
    await user.type(screen.getByLabelText("Confirm password"), GOOD);
    await press(user, "Save new password");
    expect(auth.confirmResetPassword).toHaveBeenCalledWith({
      username: "amina@example.com",
      confirmationCode: "123456",
      newPassword: GOOD,
    });
    expect(await screen.findByTestId("landed")).toHaveTextContent("/sign-in");
    expect(screen.getByTestId("landed")).toHaveTextContent("Password changed.");
    expect(screen.getByTestId("landed")).toHaveTextContent("amina@example.com");
  });

  it("keeps a weak password from being sent", async () => {
    renderAt("/reset-password", <ResetPassword />);
    const user = await requestCode();
    await toPassword(user);
    await choose(user, "weakpassword");
    await press(user, "Save new password");
    expect(auth.confirmResetPassword).not.toHaveBeenCalled();
    expect(screen.getByText("Meet every rule below")).toBeInTheDocument();
    expect(screen.getByText(/A number/).closest("li")).not.toHaveClass("rule-met");
  });

  it("goes back to a refused code with the password kept, and saves on the right one", async () => {
    auth.confirmResetPassword.mockRejectedValueOnce(cognitoError("ExpiredCodeException")).mockResolvedValue(undefined);
    renderAt("/reset-password", <ResetPassword />);
    const user = await requestCode();
    await toPassword(user);
    await choose(user, GOOD);
    await press(user, "Save new password");
    expect(await screen.findByRole("heading", { name: "Enter the code" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("That code has expired.");
    expect(screen.getByLabelText("Digit 1 of 6")).toHaveValue("");
    pasteCode("654321");
    await press(user, "Save new password");
    expect(auth.confirmResetPassword).toHaveBeenLastCalledWith(expect.objectContaining({ confirmationCode: "654321", newPassword: GOOD }));
    expect(await screen.findByTestId("landed")).toHaveTextContent("/sign-in");
  });

  it("says the password may have changed already when the first answer was lost", async () => {
    auth.confirmResetPassword
      .mockRejectedValueOnce(cognitoError("NetworkError"))
      .mockRejectedValueOnce(cognitoError("ExpiredCodeException"));
    renderAt("/reset-password", <ResetPassword />);
    const user = await requestCode();
    await toPassword(user);
    await choose(user, GOOD);
    await press(user, "Save new password");
    expect(await screen.findByRole("alert")).toHaveTextContent("Atria could not be reached.");
    await press(user, "Save new password");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The password may have changed already"));
  });

  it("goes back a step, and asks again for a changed address", async () => {
    renderAt("/reset-password", <ResetPassword />);
    const user = await requestCode();
    await press(user, "Change the email");
    expect(await screen.findByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email address")).toHaveValue("amina@example.com");
    await requestCode("amina.ngo@example.com");
    expect(auth.resetPassword).toHaveBeenLastCalledWith({ username: "amina.ngo@example.com" });
  });

  it("asks someone who never confirmed their email to do that first", async () => {
    auth.resetPassword.mockRejectedValue(cognitoError("InvalidParameterException"));
    auth.resendSignUpCode.mockResolvedValue(undefined);
    renderAt("/reset-password", <ResetPassword />, { email: "amina@example.com" });
    await press(userEvent.setup(), "Send the code");
    expect(await screen.findByTestId("landed")).toHaveTextContent("/verify-email");
  });

  it("sends staff back to the console sign-in, through the staff client", async () => {
    auth.confirmResetPassword.mockResolvedValue(undefined);
    renderAt("/staff/reset-password", <ResetPassword audience="staff" />);
    expect(config.configureFor).toHaveBeenCalledWith("staff");
    expect(screen.queryByText(/Signed up with Google/)).not.toBeInTheDocument();
    const user = await requestCode("ruth@clinic.example", "Work email or mobile");
    await toPassword(user);
    await choose(user, GOOD);
    await press(user, "Save new password");
    expect(await screen.findByTestId("landed")).toHaveTextContent("/staff/sign-in");
  });

  it("tells a colleague without an email who can help, instead of failing (FR-ACC-10)", async () => {
    auth.resetPassword.mockRejectedValue(cognitoError("InvalidParameterException"));
    renderAt("/staff/reset-password", <ResetPassword audience="staff" />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Work email or mobile"), "670 00 00 00");
    await press(user, "Send the code");
    expect(await screen.findByRole("alert")).toHaveTextContent("Ask your administrator for a new temporary password");
    expect(auth.resetPassword).toHaveBeenCalledWith({ username: "+237670000000" });
  });
});
