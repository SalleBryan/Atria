import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { api, type Me } from "../api/client";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { renderAt } from "../test/render";
import { CompleteProfile } from "./CompleteProfile";

const session = vi.hoisted(() => ({ refresh: vi.fn(), signOut: vi.fn() }));
vi.mock("../auth/session", async () => ({ useSession: () => session, SessionContext: (await import("react")).createContext(null) }));
vi.mock("../api/client", async (original) => ({ ...(await original<object>()), api: vi.fn(() => Promise.resolve({})) }));

const FROM_GOOGLE = { givenName: "Mina", familyName: "Ngo", missing: ["phone", "dateOfBirth", "terms"] } as unknown as Me;
const open = (me: Me) =>
  renderAt(
    "/home",
    <LanguageProvider>
      <CompleteProfile me={me} />
    </LanguageProvider>,
  );

describe("CompleteProfile (FR-ACC-13)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the name Google returned to be corrected, and saves only on confirm", async () => {
    open(FROM_GOOGLE);
    const user = userEvent.setup();
    const given = screen.getByLabelText("Given name");
    expect(given).toHaveValue("Mina");
    await user.clear(given);
    await user.type(given, "Amina");
    await user.type(screen.getByLabelText("Date of birth"), "02041990");
    await user.type(screen.getByLabelText("Mobile number"), "670000000");
    await user.click(screen.getByRole("checkbox"));
    expect(api).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(api).toHaveBeenCalledWith("/me", {
      method: "PATCH",
      json: { givenName: "Amina", dateOfBirth: "1990-04-02", phoneE164: "+237670000000", acceptTerms: true, preferredLanguage: "en" },
    });
    await waitFor(() => expect(session.refresh).toHaveBeenCalledWith("patient"));
  });

  it("starts empty when nothing was returned, and points at what is missing", async () => {
    open({ missing: ["phone", "dateOfBirth", "terms"] } as unknown as Me);
    await userEvent.setup().click(screen.getByRole("button", { name: "Confirm" }));
    for (const words of [/given name/, /family name/, /day, month and year/, /Cameroonian mobile/, /Agree to the terms/]) {
      expect(screen.getByText(words, { selector: ".field-error" })).toBeInTheDocument();
    }
    expect(api).not.toHaveBeenCalled();
  });

  it("asks only for what is missing besides the name", () => {
    open({ ...FROM_GOOGLE, missing: ["terms"] } as unknown as Me);
    expect(screen.queryByLabelText("Mobile number")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Date of birth")).not.toBeInTheDocument();
  });
});
