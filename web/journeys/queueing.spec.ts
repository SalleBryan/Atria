import { expect, test } from "@playwright/test";

import { looksAgain, nothingWrong, open, startOver } from "./support";

test.beforeEach(startOver);

test("a patient takes a place in the queue, arrives, is called and is seen (NFR-MNT-05)", async ({ browser }) => {
  const patient = await open(browser, "patient", "/find-care/queue");
  await patient.page.getByRole("radiogroup", { name: "Part of the day" }).getByRole("radio").first().click();
  await patient.page.getByRole("button", { name: "Take a place" }).click();
  const ticket = patient.page.getByRole("region", { name: "Visit details" });
  await expect(ticket).toContainText(/your place in the queue/i);
  await expect(ticket.getByText(/^Place \d+ of \d+$/)).toBeVisible();

  // The desk opens on the session running now, and finds them in it.
  const desk = await open(browser, "k.ngassa", "/console/queue");
  await desk.page.getByRole("button", { name: `${patient.name} has arrived` }).click();
  await expect(desk.page.getByRole("button", { name: "Here 1" })).toBeVisible();
  await looksAgain(patient);
  await expect(ticket).toContainText(/checked in/i);

  // A general practitioner's day is the queue, and who comes next is the server's decision.
  const doctor = await open(browser, "w.mbua", "/console");
  await expect(doctor.page.getByRole("region", { name: "What to do next" })).toContainText(patient.name);
  await doctor.page.getByRole("button", { name: "Call my next patient" }).click();
  const withYou = doctor.page.getByRole("region", { name: "With you now" });
  await expect(withYou).toContainText(patient.name);
  await looksAgain(patient);
  await expect(ticket).toContainText(/in consultation/i);

  await withYou.getByRole("button", { name: "Done" }).click();
  await expect(doctor.page.getByRole("button", { name: "Finished 1" })).toBeVisible();
  await patient.page.reload();
  await expect(ticket).toContainText(/attended/i);

  nothingWrong(patient, desk, doctor);
});
