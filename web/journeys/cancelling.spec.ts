import { expect, test } from "@playwright/test";

import { book, chooseTime, visitAt } from "./book";
import { nothingWrong, open, startOver } from "./support";

test.beforeEach(startOver);

test("a patient cancels a visit, and its time is free for somebody else (NFR-MNT-05)", async ({ browser }) => {
  const patient = await open(browser, "patient", "/find-care");
  const { day, time, reference } = await book(patient.page);

  await patient.page.getByRole("button", { name: "Cancel visit" }).click();
  const asked = patient.page.getByRole("dialog", { name: "Cancel this visit?" });
  await expect(asked).toContainText("You are in time");
  await expect(asked).toContainText("Full refund");
  await asked.getByRole("radio", { name: "Schedule clash" }).click();
  await asked.getByRole("button", { name: "Cancel visit" }).click();
  await expect(patient.page.getByText(new RegExp(`Visit ${reference} cancelled`))).toBeVisible();
  await patient.page.goto("/visits");
  await patient.page.getByRole("button", { name: "Past" }).click();
  await expect(patient.page.getByRole("list", { name: "Past" })).toContainText("Cancelled");

  // The first free time is that one again.
  const other = await open(browser, "patient", "/find-care");
  expect(await chooseTime(other.page)).toEqual({ day, time });

  const desk = await open(browser, "n.fotso", "/console");
  await visitAt(desk.page, day, patient.name, reference);
  await expect(desk.page.getByRole("main")).toContainText("Cancelled by patient");

  nothingWrong(patient, other, desk);
});
