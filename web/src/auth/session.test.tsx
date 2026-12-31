import { act, render, screen } from "@testing-library/react";

import { ApiError } from "../api/client";
import { reportRefused } from "../api/network";
import { TENANT } from "../tenant";
import { SessionProvider, useSession } from "./session";

const api = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ fetchAuthSession: vi.fn(), signOut: vi.fn(async () => undefined) }));
vi.mock("aws-amplify/auth", () => auth);
vi.mock("aws-amplify/utils", () => ({ Hub: { listen: () => () => undefined } }));
vi.mock("./config", () => ({ configureFor: vi.fn(), lastAudience: () => "patient", trusted: () => false, untrust: vi.fn() }));
vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), api }));

function Shown() {
  const { state, signOut } = useSession();
  return (
    <>
      <p data-testid="state">{state.status + (state.status === "signed-out" ? `:${state.why ?? ""}` : "")}</p>
      <button type="button" onClick={() => void signOut()}>
        Leave
      </button>
    </>
  );
}
const open = () =>
  render(
    <SessionProvider>
      <Shown />
    </SessionProvider>,
  );
const state = () => screen.getByTestId("state");

beforeEach(() => {
  api.mockReset().mockResolvedValue({ personId: "p", roles: ["PATIENT"] });
  auth.fetchAuthSession.mockReset().mockResolvedValue({ tokens: { accessToken: "t" } });
});

describe("who is signed in", () => {
  it("stays signed in when nothing answers, and does not ask for the password again", async () => {
    api.mockRejectedValue(new ApiError(0, "No answer."));
    open();
    await vi.waitFor(() => expect(state()).toHaveTextContent("unreachable"));
  });

  it("stays signed in when renewing the session finds no network", async () => {
    auth.fetchAuthSession.mockRejectedValue(Object.assign(new Error("no network"), { name: "NetworkError" }));
    open();
    await vi.waitFor(() => expect(state()).toHaveTextContent("unreachable"));
  });

  it("says the access ended when Atria stops accepting it on an open page", async () => {
    open();
    await vi.waitFor(() => expect(state()).toHaveTextContent("signed-in"));
    auth.fetchAuthSession.mockResolvedValue({});
    await act(async () => reportRefused());
    await vi.waitFor(() => expect(state()).toHaveTextContent("signed-out:ended"));
  });

  it("does not end a session over one refusal that no longer stands", async () => {
    open();
    await vi.waitFor(() => expect(state()).toHaveTextContent("signed-in"));
    await act(async () => reportRefused());
    expect(state()).toHaveTextContent("signed-in");
  });

  it("knows a person who chose to leave", async () => {
    open();
    await vi.waitFor(() => expect(state()).toHaveTextContent("signed-in"));
    await act(async () => screen.getByRole("button", { name: "Leave" }).click());
    await vi.waitFor(() => expect(state()).toHaveTextContent("signed-out:chosen"));
  });

  it("calls the hospital by the name of whoever is signed in, and by the site's own after", async () => {
    const site = TENANT.name;
    api.mockResolvedValue({ personId: "p", roles: ["PATIENT"], hospitalName: "Practice Hospital" });
    open();
    await vi.waitFor(() => expect(state()).toHaveTextContent("signed-in"));
    expect(TENANT.name).toBe("Practice Hospital");
    await act(async () => screen.getByRole("button", { name: "Leave" }).click());
    await vi.waitFor(() => expect(state()).toHaveTextContent("signed-out:chosen"));
    expect(TENANT.name).toBe(site);
  });
});
