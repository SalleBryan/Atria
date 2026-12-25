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

  it("will not cancel until a reason says who called it off", () => {
    const { dialog } = open();
    expect(within(dialog).getByRole("button", { name: "Cancel visit" })).toBeDisabled();
  });

  it("fr_vis_03: a clinic reason cancels as the clinic, and says the entitlement is kept", async () => {
    const { dialog, onCancelled, user } = open();
    await user.click(within(dialog).getByRole("radio", { name: "Clinician unavailable" }));
    expect(dialog).toHaveTextContent("the patient keeps a full refund");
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
    expect(dialog).toHaveTextContent("inside the 24 hour window, so it counts as a late cancellation");
  });

  it("cx_4: promises a text, not an email, to a patient with no address", async () => {
    const { dialog, onCancelled, user } = open(72, { patientHasEmail: false, patientPhone: "+237600000001" });
    await user.click(within(dialog).getByRole("radio", { name: "Clinician unavailable" }));
    expect(dialog).toHaveTextContent("Cancellation text");
    expect(dialog).not.toHaveTextContent("Cancellation email");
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
    expect(dialog).toHaveTextContent("keeps a full refund whoever cancels it");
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
    expect(submit).toBeDisabled();
    await user.click(within(dialog).getByRole("radio", { name: "The patient" }));
    // "Other" says why before it can be recorded.
    expect(submit).toBeDisabled();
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
});
