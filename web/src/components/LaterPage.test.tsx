/** A part of the app that is fetched when opened, and what happens when it does not come (NFR-PERF-03). */

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";

import "../i18n";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { later, page } from "./LaterPage";

const around = ({ children }: { children: ReactNode }) => (
  <MemoryRouter>
    <LanguageProvider>{children}</LanguageProvider>
  </MemoryRouter>
);
const missing = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/Console.js"));

describe("a page fetched on opening it", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.spyOn(page, "reload").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows once it has arrived", async () => {
    const Part = later(async () => ({ default: () => <p>the console</p> }));
    render(<Part />, { wrapper: around });
    expect(await screen.findByText("the console")).toBeInTheDocument();
    expect(page.reload).not.toHaveBeenCalled();
  });

  it("reloads once for a new release, then says so with a way to try again", async () => {
    const First = later(missing);
    const { unmount } = render(<First />, { wrapper: around });
    await vi.waitFor(() => expect(page.reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    unmount();

    const Again = later(missing);
    render(<Again />, { wrapper: around });
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(page.reload).toHaveBeenCalledTimes(2);
  });

  it("does not reload without a connection, which would lose the page", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const Part = later(missing);
    render(<Part />, { wrapper: around });
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(page.reload).not.toHaveBeenCalled();
  });
});
