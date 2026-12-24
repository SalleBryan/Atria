import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { DatePickerMenu } from "./DatePickerMenu";

afterEach(() => vi.useRealTimers());

describe("the date picker", () => {
  it("goes to the hospital's day just after midnight, while the universal one is still yesterday", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T23:30:00Z") });
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <LanguageProvider>
        <DatePickerMenu value="2026-12-20" onChange={onChange} label="Day" />
      </LanguageProvider>,
    );
    await user.click(screen.getByRole("button", { name: /Day/ }));
    await user.click(screen.getByRole("button", { name: "Today" }));
    expect(onChange).toHaveBeenCalledWith("2026-12-25");
  });
});
