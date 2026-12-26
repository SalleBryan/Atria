import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import "../i18n";
import { ApiError } from "../api/client";
import type { Appointment, AppointmentType } from "../patient/data";
import { CancelVisit } from "./CancelVisit";

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  api,
  // The screens read whole lists through apiAll, which calls api from inside its module; route it to the stub.
  apiAll: (path: string) => api(path),
}));

const HOUR = 3600 * 1000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

function visit(hoursAhead: number, more: Partial<Appointment> = {}): Appointment {
  return {
    appointmentId: "a-1",
    reference: "APT-1",
    clinicId: "c-akwa",
    patientProfileId: "pp-1",
    appointmentTypeId: "at-1",
    clinicianProfileId: "s-1",
    startAt: at(hoursAhead),
    endAt: at(hoursAhead + 0.5),
    state: "BOOKED",
    channel: "WEB",
    bookedByRole: null,
    createdAt: at(-72),
    version: 1,
    ...more,
  };
}

const TYPE = { appointmentTypeId: "at-1", name: "Follow-up", cancellationWindowMinutes: 1440 } as AppointmentType;

function open(hoursAhead = 72, more: Partial<Appointment> = {}) {
  const onCancelled = vi.fn();
  render(
    <CancelVisit
      appointment={visit(hoursAhead, more)}
      patient={{ givenName: "Ama", familyName: "Darko" }}
      clinician={undefined}
      type={TYPE}
      onClose={vi.fn()}
      onCancelled={onCancelled}
    />,
  );
  return { dialog: screen.getByRole("dialog", { name: "Cancel this visit?" }), onCancelled, user: userEvent.setup() };
}

describe("Cancelling from the desk", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.mockResolvedValue({ outcome: "CLINIC_CANCELLED" });
  });

  it("fr_vis_05: will not cancel without a reason, and asks for it", async () => {
    const { dialog, user } = open();
    for (const option of within(dialog).getAllByRole("radio")) expect(option).not.toBeChecked();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Choose a reason first");
    expect(api).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("radio", { name: "Double booking" }));
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("opens on the answer that keeps the visit", () => {
    const { dialog } = open();
    expect(within(dialog).getByRole("button", { name: "Keep appointment" })).toHaveFocus();
  });

  it("fr_vis_03: a clinic reason cancels as the clinic, and says the entitlement is kept", async () => {
    const { dialog, onCancelled, user } = open();
    await user.click(within(dialog).getByRole("radio", { name: "Clinician unavailable" }));
    expect(dialog).toHaveTextContent("Cancelled by the hospitalFull refund");
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(api).toHaveBeenCalledWith("/appointments/a-1", {
      method: "DELETE",
      json: { cancelledBy: "CLINIC", reason: "Clinician unavailable" },
    });
    expect(onCancelled).toHaveBeenCalledWith(expect.stringContaining("Ama Darko is told by email"));
  });

  it("warns that a patient's cancellation inside the window is late", async () => {
    const { dialog, user } = open(10);
    await user.click(within(dialog).getByRole("radio", { name: "Patient called to cancel" }));
    expect(dialog).toHaveTextContent("Counts as a late cancellation");
    expect(dialog).toHaveTextContent("Less than 24 hours ahead");
    expect(dialog).toHaveTextContent("Partial refund");
  });

  it("holds the visit to the window it was booked on, not one set since (ADR 0034)", async () => {
    const { dialog, user } = open(10, { cancellationWindowMinutes: 240 });
    await user.click(within(dialog).getByRole("radio", { name: "Patient called to cancel" }));
    expect(dialog).not.toHaveTextContent("Counts as a late cancellation");
    expect(dialog).toHaveTextContent("Full refund");
  });

  it("cx_4: promises a text, not an email, to a patient with no address", async () => {
    const { dialog, onCancelled, user } = open(72, { patientHasEmail: false, patientPhone: "+237600000001" });
    await user.click(within(dialog).getByRole("radio", { name: "Clinician unavailable" }));
    expect(dialog).toHaveTextContent("so they are told by text");
    expect(dialog).not.toHaveTextContent("told by email");
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(onCancelled).toHaveBeenCalledWith(expect.stringContaining("so they are told by text"));
  });

  it("cx_4: says when Atria has no way to tell them", async () => {
    const { dialog } = open(72, { patientHasEmail: false, patientPhone: null });
    expect(dialog).toHaveTextContent("Atria cannot tell them");
  });

  it("d_07: a time the hospital took away is never a late cancellation", async () => {
    const { dialog, user } = open(1, { state: "DISRUPTED" });
    await user.click(within(dialog).getByRole("radio", { name: "Patient called to cancel" }));
    expect(dialog).toHaveTextContent("The hospital took this time awayFull refund");
    expect(dialog).not.toHaveTextContent("late cancellation");
  });

  it("keeps the note box closed until Other is chosen", async () => {
    const { dialog, user } = open();
    expect(within(dialog).queryByRole("textbox", { name: "Note" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "Double booking" }));
    expect(within(dialog).queryByRole("textbox", { name: "Note" })).not.toBeInTheDocument();
  });

  it("asks who called it off for any other reason, and keeps the note", async () => {
    const { dialog, user } = open();
    await user.click(within(dialog).getByRole("radio", { name: "Other" }));
    const submit = within(dialog).getByRole("button", { name: "Cancel visit" });
    await user.click(submit);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Say who called it off");
    await user.click(within(dialog).getByRole("radio", { name: "The patient" }));
    // "Other" says why before it can be recorded.
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Say why");
    expect(api).not.toHaveBeenCalled();
    await user.type(within(dialog).getByRole("textbox", { name: "Note" }), "Moved away");
    await user.click(submit);
    expect(api).toHaveBeenCalledWith("/appointments/a-1", {
      method: "DELETE",
      json: { cancelledBy: "PATIENT", reason: "Other: Moved away" },
    });
  });

  it("says what went wrong and that nothing changed", async () => {
    api.mockRejectedValue(new ApiError(409, "that appointment is already cancelled"));
    const { dialog, onCancelled, user } = open();
    await user.click(within(dialog).getByRole("radio", { name: "Double booking" }));
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(await within(dialog).findByText("That appointment is already cancelled. Nothing was changed; try again.")).toBeInTheDocument();
    expect(onCancelled).not.toHaveBeenCalled();
  });

  it("f16: reads the visit again when no answer came back, and says it is done if it is", async () => {
    api
      .mockRejectedValueOnce(new ApiError(0, "No answer", undefined, true))
      .mockResolvedValueOnce(visit(72, { state: "CLINIC_CANCELLED" }));
    const { dialog, onCancelled, user } = open();
    await user.click(within(dialog).getByRole("radio", { name: "Double booking" }));
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(onCancelled).toHaveBeenCalledWith(expect.stringContaining("APT-1"));
  });
});
