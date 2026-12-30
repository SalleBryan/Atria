import { expect, test } from "@playwright/test";

import { chooseTime, referenceOn, visitAt } from "./book";
import { nothingWrong, open, startOver } from "./support";

test.beforeEach(startOver);

test("a patient books a specialist, and the desk and the doctor see it (NFR-MNT-05)", async ({ browser }) => {
  const patient = await open(browser, "patient", "/find-care");
  const { day, time } = await chooseTime(patient.page);
  await patient.page.getByRole("button", { name: "Book", exact: true }).click();
  const questions = patient.page.getByRole("dialog", { name: "Before your visit" });
  await questions.getByLabel(/What would you like the clinician to look at/).fill("Short of breath on the stairs");
  await questions.getByText(/^Share my answers/).click();
  await expect(questions.getByRole("checkbox", { name: /Share my answers/ })).toBeChecked();
  await questions.getByRole("button", { name: "Share and book" }).click();
  await expect(patient.page.getByText(/you are booked/i)).toBeVisible();
  const reference = await referenceOn(patient.page);
  await expect(patient.page.getByRole("main")).toContainText(time);

  // It is held: nobody else is offered that time.
  const other = await open(browser, "patient", "/find-care");
  await chooseTime(other.page);
  await expect(other.page.getByRole("radiogroup", { name: "Time" }).getByRole("radio", { name: time })).toHaveCount(0);

  // The unit's desk finds it on its day, and is not shown what the patient told the doctor.
  const desk = await open(browser, "n.fotso", "/console");
  await visitAt(desk.page, day, patient.name, reference);
  await expect(desk.page.getByRole("main")).toContainText("Confirmed");
  await expect(desk.page.getByRole("main")).not.toContainText("Short of breath");

  const doctor = await open(browser, "j.nkoulou", "/console");
  await visitAt(doctor.page, day, patient.name, reference);
  await expect(doctor.page.getByRole("main")).toContainText("Short of breath on the stairs");

  nothingWrong(patient, other, desk, doctor);
});
