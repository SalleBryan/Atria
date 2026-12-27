import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { api, ApiError } from "../api/client";
import en from "../i18n/locales/en/deskNotice.json";
import fr from "../i18n/locales/fr/deskNotice.json";
import pcm from "../i18n/locales/pcm/deskNotice.json";
import { NoticePart, type NoticeStanding } from "./DeskNotice";

vi.mock("../api/client", async (real) => ({ ...(await real<typeof import("../api/client")>()), api: vi.fn() }));

const DESK: NoticeStanding = { answer: "AGREED", how: "DESK", at: "2026-12-27T09:00:00Z", language: "fr", askedBy: "Nadine Fotso" };
const onChanged = vi.fn();
const show = (standing: NoticeStanding | null, keeps = true) =>
  render(<NoticePart id="pp-1" name="Brice" child={false} standing={standing} keeps={keeps} onChanged={onChanged} />);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api).mockResolvedValue({});
});

test("every language says the same things, in the same version", () => {
  for (const words of [fr, pcm]) {
    expect(words.version).toBe(en.version);
    expect(words.own).toHaveLength(en.own.length);
    expect(words.child).toHaveLength(en.child.length);
  }
});

test("fr_prv_01: an imported patient is read to later, and the answer is kept", async () => {
  show(null);
  expect(screen.getByText("Privacy notice not read yet")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Read it now" }));
  const sheet = within(await screen.findByRole("dialog", { name: "Read aloud to Brice" }));
  expect(sheet.queryByRole("radio", { name: "Ask later" })).not.toBeInTheDocument();
  fireEvent.click(sheet.getByRole("button", { name: "Save their answer" }));
  expect(sheet.getByText("Choose what they said.")).toBeInTheDocument();
  fireEvent.click(sheet.getByRole("button", { name: "Pidgin" }));
  fireEvent.click(sheet.getByRole("radio", { name: "Yes" }));
  fireEvent.click(sheet.getByRole("button", { name: "Save their answer" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Saved: Brice agrees."));
  expect(api).toHaveBeenCalledWith("/patients/pp-1/privacy-notice", {
    method: "PUT",
    json: { answer: "AGREED", language: "pcm", version: en.version },
  });
});

test("fr_prv_05: somebody who agreed at the desk can change their mind", async () => {
  show(DESK);
  expect(screen.getByText("27 December 2026, read by Nadine Fotso")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "More about the privacy notice" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "They changed their mind" }));
  const sheet = within(await screen.findByRole("dialog"));
  fireEvent.click(sheet.getByRole("radio", { name: "No" }));
  expect(sheet.getByText(/an administrator can delete the record/)).toBeInTheDocument();
  fireEvent.click(sheet.getByRole("button", { name: "Save their answer" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Saved: Brice does not agree."));
});

test("a refusal says what can be done about the record", () => {
  show({ ...DESK, answer: "REFUSED" });
  expect(screen.getByText("Did not agree to the privacy notice")).toBeInTheDocument();
  expect(screen.getByText("An administrator can delete this record.")).toBeInTheDocument();
});

test("an account and a guardian agreed in writing, so nobody is asked again", () => {
  const { rerender } = show({ answer: "AGREED", how: "ONLINE", at: DESK.at });
  expect(screen.getByText("Agreed online, 27 December 2026")).toBeInTheDocument();
  rerender(
    <NoticePart id="pp-1" name="Brice" child standing={{ answer: "AGREED", how: "GUARDIAN", at: DESK.at }} keeps onChanged={onChanged} />,
  );
  expect(screen.getByText("Agreed by their guardian, 27 December 2026")).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("a colleague who may not record it only sees where it stands", () => {
  show(null, false);
  expect(screen.getByText("The front desk reads it to them.")).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("says so when they have agreed online in the meantime", async () => {
  vi.mocked(api).mockRejectedValue(new ApiError(409, "agreed already", { rule: "AGREED_ALREADY" }));
  show(null);
  fireEvent.click(screen.getByRole("button", { name: "Read it now" }));
  const sheet = within(await screen.findByRole("dialog"));
  fireEvent.click(sheet.getByRole("radio", { name: "Yes" }));
  fireEvent.click(sheet.getByRole("button", { name: "Save their answer" }));
  expect(await sheet.findByText(/They agreed online or through a guardian already/)).toBeInTheDocument();
  expect(onChanged).not.toHaveBeenCalled();
});
