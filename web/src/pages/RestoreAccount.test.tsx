import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { Me } from "../api/client";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { renderAt } from "../test/render";
import { RestoreAccount } from "./RestoreAccount";

const { api, session } = vi.hoisted(() => ({ api: vi.fn(), session: { refresh: vi.fn(), signOut: vi.fn() } }));
vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), api }));
vi.mock("../auth/session", async (original) => ({
  ...(await original<typeof import("../auth/session")>()),
  useSession: () => session,
}));

const deleted = (by: "SELF" | "ADMIN") =>
  ({
    roles: ["PATIENT"],
    deletion: { by, graceDays: 30, requestedAt: "", purgeAt: new Date(Date.now() + 23 * 86400000 - 5000).toISOString() },
  }) as unknown as Me;

const open = (by: "SELF" | "ADMIN" = "SELF") =>
  renderAt(
    "/home",
    <LanguageProvider>
      <RestoreAccount me={deleted(by)} />
    </LanguageProvider>,
  );

describe("RestoreAccount", () => {
  beforeEach(() => vi.resetAllMocks());

  it("says how long is left and what does not come back", () => {
    open();
    expect(screen.getByText("23")).toBeInTheDocument();
    expect(screen.getByText(/Erased for good on/)).toBeInTheDocument();
    expect(screen.getByText(/Cancelled visits stay cancelled/)).toBeInTheDocument();
  });

  it("restores the account and reads it again", async () => {
    api.mockResolvedValue({ restored: true });
    session.refresh.mockResolvedValue({ status: "signed-in" });
    open();
    await userEvent.setup().click(screen.getByRole("button", { name: "Restore my account" }));
    expect(api).toHaveBeenCalledWith("/me/restore", { method: "POST" });
    await waitFor(() => expect(session.refresh).toHaveBeenCalledWith("patient"));
  });

  it("says why when it could not, and can be pressed again", async () => {
    api.mockRejectedValue(new Error("Atria could not be reached."));
    open();
    await userEvent.setup().click(screen.getByRole("button", { name: "Restore my account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Atria could not be reached.");
    expect(screen.getByRole("button", { name: "Restore my account" })).toBeEnabled();
  });

  it("signs out when it stays deleted", async () => {
    open();
    await userEvent.setup().click(screen.getByRole("button", { name: "Keep it deleted and sign out" }));
    expect(session.signOut).toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it("leaves an account the hospital deleted to the hospital", () => {
    open("ADMIN");
    expect(screen.queryByRole("button", { name: "Restore my account" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });
});
