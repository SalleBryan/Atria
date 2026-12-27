import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError } from "../api/client";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { VisitFeedback } from "./VisitFeedback";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), api }));

const OPEN = { appointmentId: "a-1", until: "2027-01-10T09:00:00Z", given: null };
const GIVEN = {
  waitingScore: 2,
  clarityScore: 5,
  respectScore: 4,
  wouldReturn: true,
  comment: "Thank you.",
  flagged: false,
  submittedAt: "2026-12-27T09:00:00Z",
};
const show = () =>
  render(
    <LanguageProvider>
      <VisitFeedback appointmentId="a-1" doctor="Dr Marie Nkeng" />
    </LanguageProvider>,
  );
const pick = (user: ReturnType<typeof userEvent.setup>, group: RegExp, name: RegExp) =>
  user.click(within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name }));

beforeEach(() => {
  api.mockReset();
  localStorage.clear();
});

describe("what a patient says of a visit", () => {
  it("shows nothing where the hospital does not ask, or when it cannot be read", async () => {
    api.mockResolvedValueOnce({ ...OPEN, until: null });
    const { container, unmount } = show();
    await vi.waitFor(() => expect(api).toHaveBeenCalled());
    expect(container.querySelector("section")).toBeNull();
    unmount();
    api.mockRejectedValueOnce(new ApiError(500, "no"));
    expect(show().container.querySelector("section")).toBeNull();
  });

  it("points at what is missing, then sends the answers once", async () => {
    api.mockResolvedValueOnce(OPEN);
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Say how it went" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getAllByText("Choose from 1 to 5.")).toHaveLength(3);
    expect(screen.getByText("Choose yes or no.")).toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(1);

    await pick(user, /The wait/, /2, Poor/);
    await pick(user, /clearly/, /5, Very good/);
    await pick(user, /respect/, /4, Good/);
    await pick(user, /come back/, /Yes/);
    api.mockResolvedValueOnce({ appointmentId: "a-1", until: null, given: GIVEN });
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(api).toHaveBeenLastCalledWith("/appointments/a-1/feedback", {
      method: "POST",
      json: { waitingScore: 2, clarityScore: 5, respectScore: 4, wouldReturn: true, comment: "", flagged: false },
    });
    expect(await screen.findByText("Thank you. The hospital has your answers.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Say how it went" })).not.toBeInTheDocument();
  });

  it("asks what happened when a concern is marked, and says it names the visit", async () => {
    api.mockResolvedValueOnce(OPEN);
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Say how it went" }));
    expect(screen.getByText(/then see which visit it was/)).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByText(/Say what happened, so that somebody/)).toBeInTheDocument();
  });

  it("shows the answers given elsewhere when they were already sent", async () => {
    api.mockResolvedValueOnce(OPEN);
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Say how it went" }));
    for (const group of [/The wait/, /clearly/, /respect/]) await pick(user, group, /3, Fair/);
    await pick(user, /come back/, /No/);
    api.mockRejectedValueOnce(new ApiError(409, "answered", { rule: "ANSWERED" }));
    api.mockResolvedValueOnce({ appointmentId: "a-1", until: null, given: GIVEN });
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("What you said")).toBeInTheDocument();
  });
});
