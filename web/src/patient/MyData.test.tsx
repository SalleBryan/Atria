import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { api, ApiError } from "../api/client";
import { saveMyData } from "../utils/myDataExport";
import { MyDataRow } from "./MyData";

vi.mock("../api/client", async (real) => ({ ...(await real<typeof import("../api/client")>()), api: vi.fn() }));
vi.mock("../utils/myDataExport", () => ({ saveMyData: vi.fn() }));
vi.mock("../auth/session", () => ({ useSession: () => ({ state: { status: "signed-in", me: { patientProfileId: "pp-1" } } }) }));
const children = vi.hoisted(() => ({ list: [] as object[] }));
vi.mock("./children", () => ({ useChildren: () => ({ state: { status: "ready", data: { children: children.list } } }) }));

const COPY = { format: "atria.my-data.v1" };
const onSaid = vi.fn();

async function open() {
  render(<MyDataRow onSaid={onSaid} />);
  fireEvent.click(screen.getByRole("button", { name: "Get a copy" }));
  return within(await screen.findByRole("dialog"));
}

beforeEach(() => {
  vi.resetAllMocks();
  children.list = [];
  vi.mocked(api).mockResolvedValue(COPY);
});

test("a patient gets a document to read, or a data file", async () => {
  const sheet = await open();
  expect(sheet.queryByText("Whose data")).not.toBeInTheDocument();
  expect(sheet.getByRole("radio", { name: "A document" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(sheet.getByRole("radio", { name: "A data file" }));
  fireEvent.click(sheet.getByRole("button", { name: "Download" }));
  await waitFor(() => expect(onSaid).toHaveBeenLastCalledWith("The copy is in your downloads."));
  expect(api).toHaveBeenCalledWith("/me/export", { method: "POST", json: { patientProfileId: "pp-1" } });
  expect(saveMyData).toHaveBeenCalledWith("json", COPY, expect.objectContaining({ lng: "en" }));
});

test("a guardian may choose a child, but not one who has come of age", async () => {
  children.list = [
    { patientProfileId: "pp-2", givenName: "Junior", familyName: "Ngo", ofAge: false },
    { patientProfileId: "pp-3", givenName: "Estelle", familyName: "Ngo", ofAge: true },
  ];
  const sheet = await open();
  fireEvent.click(sheet.getByRole("button", { name: /Whose data/ }));
  expect(screen.queryByRole("option", { name: "Estelle Ngo" })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("option", { name: "Junior Ngo" }));
  fireEvent.click(sheet.getByRole("button", { name: "Download" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/me/export", { method: "POST", json: { patientProfileId: "pp-2" } }));
});

test("when it cannot be made nothing is saved, and the sheet says so", async () => {
  vi.mocked(api).mockRejectedValue(new ApiError(500, "no"));
  const sheet = await open();
  fireEvent.click(sheet.getByRole("button", { name: "Download" }));
  await waitFor(() => expect(sheet.getAllByRole("alert").length).toBeGreaterThan(0));
  expect(saveMyData).not.toHaveBeenCalled();
  expect(sheet.getByRole("button", { name: "Download" })).toBeEnabled();
});
