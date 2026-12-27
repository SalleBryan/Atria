import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError } from "../api/client";
import { SessionContext } from "../auth/session";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { ConfirmPhone } from "./ConfirmPhone";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), api }));

const refresh = vi.fn(async () => undefined);
const onDone = vi.fn();
const inAMinute = () => new Date(Date.now() + 60_000).toISOString();

function show(isNew = false) {
  render(
    <SessionContext.Provider value={{ state: { status: "signed-out" }, refresh, signOut: vi.fn() } as never}>
      <LanguageProvider>
        <ConfirmPhone number="+237670000142" isNew={isNew} audience="patient" onDone={onDone} onClose={vi.fn()} />
      </LanguageProvider>
    </SessionContext.Provider>,
  );
  return userEvent.setup();
}

const refusal = (status: number, detail: object) => new ApiError(status, "no", detail);
const type = async (user: ReturnType<typeof userEvent.setup>, code: string) => {
  await user.click(screen.getByLabelText(/1 of 6/));
  await user.keyboard(code);
};

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
});

describe("confirming a mobile number", () => {
  it("texts nothing until it is asked, and never shows the whole number", () => {
    show();
    expect(api).not.toHaveBeenCalled();
    expect(screen.queryByText(/670000142/)).not.toBeInTheDocument();
  });

  it("sends a code, takes it, and reads the account again", async () => {
    api.mockResolvedValue({ nextAt: inAMinute() });
    const user = show();
    await user.click(screen.getByRole("button", { name: "Send the code" }));
    expect(api).toHaveBeenCalledWith("/me/phone/code", { method: "POST", json: {} });
    expect(await screen.findByRole("button", { name: /New code in/ })).toBeDisabled();
    await type(user, "246810");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(api).toHaveBeenLastCalledWith("/me/phone/verify", { method: "POST", json: { code: "246810" } });
    expect(refresh).toHaveBeenCalledWith("patient");
    expect(onDone).toHaveBeenCalled();
  });

  it("names the new number when one takes the old one's place", async () => {
    api.mockResolvedValue({ nextAt: inAMinute() });
    const user = show(true);
    await user.click(screen.getByRole("button", { name: "Send the code" }));
    expect(api).toHaveBeenCalledWith("/me/phone/code", { method: "POST", json: { phoneE164: "+237670000142" } });
  });

  it("says how many tries are left, and does not send half a code", async () => {
    api.mockResolvedValueOnce({ nextAt: inAMinute() });
    const user = show();
    await user.click(screen.getByRole("button", { name: "Send the code" }));
    await type(user, "12");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Enter all 6 digits.")).toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(1);
    api.mockRejectedValueOnce(refusal(400, { rule: "CODE_WRONG", left: 1 }));
    await type(user, "111111");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("That is not the code. You have 1 try left.")).toBeInTheDocument();
    expect(screen.getByLabelText(/1 of 6/)).toHaveValue("");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("lets a code already on its way be entered", async () => {
    api.mockRejectedValueOnce(refusal(429, { rule: "CODE_JUST_SENT", nextAt: inAMinute() }));
    const user = show();
    await user.click(screen.getByRole("button", { name: "Send the code" }));
    expect(await screen.findByText(/A code has just been sent/)).toBeInTheDocument();
    expect(screen.getByLabelText(/1 of 6/)).toBeInTheDocument();
  });

  it("says when no more can be sent today", async () => {
    api.mockRejectedValueOnce(refusal(429, { rule: "TOO_MANY_TODAY" }));
    const user = show();
    await user.click(screen.getByRole("button", { name: "Send the code" }));
    expect(await screen.findByText(/No more codes can be sent today/)).toBeInTheDocument();
  });
});
