import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";

import { App } from "./App";
import { SessionContext } from "./auth/session";
import "./i18n";
import { LanguageProvider } from "./i18n/LanguageProvider";

// Stand-ins for the dashboards, so a redirect has somewhere to land. Built
// with createElement, since a hoisted mock runs before JSX's runtime loads.
vi.mock("./patient/routes", async () => {
  const { createElement } = await import("react");
  const { Route } = await import("react-router-dom");
  return { patientRoutes: createElement(Route, { path: "/home", element: "home" }), fetchRest: () => undefined };
});
vi.mock("./staff/routes", async () => {
  const { createElement } = await import("react");
  const { Route } = await import("react-router-dom");
  return { staffRoutes: createElement(Route, { path: "/console", element: "console" }) };
});

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderAt(path: string, state: unknown) {
  const session = { state, refresh: vi.fn(), signOut: vi.fn() };
  render(
    <SessionContext.Provider value={session as never}>
      <MemoryRouter initialEntries={[path]}>
        <LanguageProvider>
          <App />
        </LanguageProvider>
        <Where />
      </MemoryRouter>
    </SessionContext.Provider>,
  );
}

describe("the sign-in pages", () => {
  it.each([
    ["/sign-in", "patient", "/home"],
    ["/create-account", "patient", "/home"],
    ["/staff/sign-in", "staff", "/console"],
    ["/reset-password", "staff", "/console"],
  ])("send someone already signed in from %s to their dashboard", async (path, audience, landing) => {
    renderAt(path, { status: "signed-in", me: { roles: [] }, audience });
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(landing));
    expect(await screen.findByText(landing.slice(1))).toBeInTheDocument();
  });

  it("show the front page to someone signed out", () => {
    renderAt("/", { status: "signed-out" });
    expect(screen.getByRole("heading", { name: "Care that keeps time with you." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Staff sign-in" })).toHaveAttribute("href", "/staff/sign-in");
  });

  it("keep the front page's links in a menu on a phone", async () => {
    const user = userEvent.setup();
    renderAt("/", { status: "signed-out" });
    await user.click(screen.getByRole("button", { name: "Menu" }));
    const menu = within(screen.getByRole("dialog", { name: "Menu" }));
    expect(menu.getByRole("link", { name: "How it works" })).toHaveAttribute("href", "#how");
    expect(menu.getByRole("link", { name: "Find a clinician" })).toHaveAttribute("href", "/sign-in");
    expect(menu.getByRole("link", { name: "Staff sign-in" })).toHaveAttribute("href", "/staff/sign-in");
    await user.click(menu.getByRole("button", { name: "Help" }));
    expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Help" })).toBeInTheDocument();
  });
});
