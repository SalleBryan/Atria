/** Light, dark or the device's: chosen, remembered, followed, and right from the first paint. */

import { readFileSync } from "node:fs";

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeSwitcher } from "./components/ThemeSwitcher";
import { followTheme, rememberHome, setTheme, storedTheme, useLightOnly } from "./theme";

const on = () => document.documentElement.dataset.theme;
let dark = false;
let tell: () => void = () => {};

function device(isDark: boolean) {
  dark = isDark;
  tell();
}

beforeEach(() => {
  dark = false;
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return dark;
    },
    addEventListener: (_: string, changed: () => void) => (tell = changed),
  }));
  followTheme();
});
afterEach(() => {
  act(() => setTheme("system"));
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("the choice", () => {
  it("follows the device until somebody chooses", () => {
    expect(storedTheme()).toBe("system");
    device(true);
    expect(on()).toBe("dark");
    device(false);
    expect(on()).toBe("light");
  });

  it("is made in the menu, holds against the device, and is remembered", () => {
    render(<ThemeSwitcher />);
    fireEvent.click(screen.getByRole("button", { name: "Colours" }));
    expect(screen.getByRole("menuitemradio", { name: "Same as this device" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Dark" }));
    expect(on()).toBe("dark");
    expect(storedTheme()).toBe("dark");
    device(false);
    expect(on()).toBe("dark");
  });

  it("is taken from another tab", () => {
    localStorage.setItem("atria.theme", "dark");
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "atria.theme" })));
    expect(on()).toBe("dark");
  });

  it("gives way on a page drawn in light alone, and comes back after it", () => {
    const Front = () => {
      useLightOnly();
      return null;
    };
    setTheme("dark");
    const { unmount } = render(<Front />);
    expect(on()).toBe("light");
    unmount();
    expect(on()).toBe("dark");
  });
});

describe("the first paint", () => {
  const script = /<script>([\s\S]*?)<\/script>/.exec(readFileSync("index.html", "utf8"))![1]!;
  function firstPaint(path: string) {
    delete document.documentElement.dataset.theme;
    document.head.innerHTML = '<meta name="theme-color" content="#2461db" />';
    window.history.replaceState(null, "", path);
    new Function(script)();
    return on();
  }

  it.each([
    ["light", true],
    ["dark", false],
    ["system", true],
    ["system", false],
  ] as const)("with %s chosen and a dark device %s, is what the app then shows", (theme, isDark) => {
    device(isDark);
    act(() => setTheme(theme));
    const later = on();
    expect(firstPaint("/find-care")).toBe(later);
  });

  it('starts the front page in light, and "/" in dark for somebody whose Home it opens', () => {
    act(() => setTheme("dark"));
    expect(firstPaint("/")).toBe("light");
    rememberHome(true);
    expect(firstPaint("/")).toBe("dark");
    expect(document.querySelector("meta")!.content).toBe("#0d1424");
  });

  it("copes with storage that is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    device(true);
    expect(firstPaint("/find-care")).toBe("dark");
    vi.restoreAllMocks();
  });
});
