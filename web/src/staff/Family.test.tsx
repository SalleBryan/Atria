import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, test, vi } from "vitest";

import { api, ApiError } from "../api/client";
import { type Family, FamilyPart, JoinAccount } from "./Family";

vi.mock("../api/client", async (real) => ({ ...(await real<typeof import("../api/client")>()), api: vi.fn() }));

const CHILD = {
  patientProfileId: "pp-child",
  patientNumber: "DEM-000200",
  givenName: "Junior",
  familyName: "Ngo",
  phoneE164: "",
  dateOfBirth: "2015-05-03",
  hasAccount: false,
};
const ADULT = {
  patientProfileId: "pp-adult",
  patientNumber: "DEM-000100",
  givenName: "Amina",
  familyName: "Ngo",
  phoneE164: "+237691234567",
  dateOfBirth: "1990-02-11",
};
const GUARDIAN = { ...ADULT, relation: "PARENT" as const };
const onChanged = vi.fn();

function show(family: Family, { keeps = true, patient = CHILD } = {}) {
  return render(
    <MemoryRouter>
      <FamilyPart patient={patient} family={family} keeps={keeps} onChanged={onChanged} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api).mockImplementation((path: string) => Promise.resolve(path.startsWith("/patients?") ? { results: [CHILD, ADULT] } : {}));
});

test("the desk links a guardian once it has seen the papers", async () => {
  show({ underAge: true, guardian: null, children: [] });
  fireEvent.click(screen.getByRole("button", { name: "Link a guardian" }));
  const sheet = within(await screen.findByRole("dialog"));
  fireEvent.click(sheet.getByRole("button", { name: "Link them" }));
  expect(sheet.getByText("Choose the guardian.")).toBeInTheDocument();
  expect(sheet.getByText("See their papers first.")).toBeInTheDocument();

  fireEvent.change(sheet.getByRole("combobox"), { target: { value: "Ngo" } });
  const found = await sheet.findByRole("list", { name: "Patients found" });
  // The child whose record this is cannot be their own guardian.
  expect(within(found).getAllByRole("button")).toHaveLength(1);
  fireEvent.click(within(found).getByRole("button", { name: /Amina Ngo/ }));
  fireEvent.click(sheet.getByRole("button", { name: /Who they are to the child/ }));
  fireEvent.click(await screen.findByRole("option", { name: "Parent" }));
  fireEvent.click(sheet.getByRole("checkbox"));
  fireEvent.click(sheet.getByRole("button", { name: "Link them" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Junior Ngo now has a guardian."));
  expect(api).toHaveBeenCalledWith("/patients/pp-child/guardian", {
    method: "PUT",
    json: { guardianPatientProfileId: "pp-adult", relation: "PARENT", consent: true },
  });
});

test("ending a link needs a reason, and says why it was refused", async () => {
  show({ underAge: true, guardian: GUARDIAN, children: [] });
  expect(screen.getByText(/Parent · \+237 6 91 23 45 67/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "More for Amina Ngo" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "End the link" }));
  const sheet = within(await screen.findByRole("dialog"));
  fireEvent.click(sheet.getByRole("button", { name: "End the link" }));
  expect(sheet.getByText("Say why, in a few words.")).toBeInTheDocument();
  expect(api).not.toHaveBeenCalled();
  fireEvent.change(sheet.getByRole("textbox"), { target: { value: "The court gave care to an aunt" } });
  fireEvent.click(sheet.getByRole("button", { name: "End the link" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Junior Ngo no longer has a guardian."));
});

test("a new account is joined to its record, and a refusal is put in plain words", async () => {
  render(<JoinAccount patient={CHILD} onChanged={onChanged} />);
  fireEvent.click(screen.getByRole("button", { name: "Join an account to this record" }));
  const sheet = within(await screen.findByRole("dialog"));
  fireEvent.change(sheet.getByRole("combobox"), { target: { value: "Ngo" } });
  fireEvent.click(await sheet.findByRole("button", { name: /Amina Ngo/ }));
  vi.mocked(api).mockRejectedValueOnce(new ApiError(409, "no", { rule: "NOT_THE_SAME_PERSON" }));
  fireEvent.click(sheet.getByRole("button", { name: "Join them" }));
  expect(await sheet.findByText("The two dates of birth are not the same.")).toBeInTheDocument();
  expect(onChanged).not.toHaveBeenCalled();
});

test("colleagues who may not change it only read it, and an adult with an account with no family shows nothing", () => {
  const read = show({ underAge: true, guardian: null, children: [] }, { keeps: false });
  expect(screen.getByText("This patient is under age. The front desk links their guardian.")).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  read.unmount();
  const adult = show({ underAge: false, guardian: null, children: [] }, { patient: { ...CHILD, hasAccount: true } });
  expect(adult.container).toBeEmptyDOMElement();
});

test("a guardian's record names the children in their care", () => {
  show(
    { underAge: false, guardian: null, children: [{ ...CHILD, relation: "PARENT", ofAge: false }] },
    { patient: { ...ADULT, hasAccount: true } },
  );
  expect(screen.getByRole("link", { name: "Open the record of Junior Ngo" })).toHaveAttribute("href", "/console/patients/pp-child");
});
