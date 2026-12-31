import { expect, type Page } from "@playwright/test";

/** The first time still free with a cardiologist, some days ahead: far enough to cancel in time, and never a public holiday. */
export async function chooseTime(page: Page): Promise<{ day: string; time: string }> {
  await page.getByRole("link", { name: /Dr Jean-Paul Nkoulou/ }).click();
  const day = page
    .getByRole("radiogroup", { name: "Day" })
    .getByRole("radio", { name: /\d free/ })
    .nth(2);
  await day.click();
  await expect(day).toBeChecked();
  const time = page.getByRole("radiogroup", { name: "Time" }).getByRole("radio").first();
  await time.click();
  await expect(time).toBeChecked();
  return { day: (await day.innerText()).replace(/\s+/g, " ").match(/^\w+ \d+/)![0], time: await time.innerText() };
}

/** Book it, answering nothing, and open the visit. */
export async function book(page: Page) {
  const chosen = await chooseTime(page);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await page.getByRole("button", { name: "Book without answers" }).click();
  await expect(page.getByText(/you are booked/i)).toBeVisible();
  const reference = await referenceOn(page);
  await page.getByRole("link", { name: "View my visit" }).click();
  await expect(page.getByRole("region", { name: "Visit details" })).toContainText(reference);
  return { ...chosen, reference };
}

export async function referenceOn(page: Page): Promise<string> {
  return (
    await page
      .getByText(/APT-[0-9A-F]+/)
      .first()
      .innerText()
  ).match(/APT-[0-9A-F]+/)![0];
}

/** Find a visit as the console does: its day, the patient, the visit's own page. */
export async function visitAt(page: Page, day: string, patient: string, reference: string) {
  const [, date] = day.split(" ");
  const days = page.getByRole("navigation", { name: "Days" });
  const itsDay = days.getByRole("button", { name: new RegExp(`day, ${date} `) });
  await expect(days).toBeVisible();
  // A computer lists one week at a time, and the visit may be in the next.
  if (!(await itsDay.isVisible())) await page.getByRole("button", { name: "Next week" }).click();
  await itsDay.click();
  await page
    .getByRole("list", { name: /visits/i })
    .getByRole("button", { name: new RegExp(patient) })
    .click();
  // A computer shows the visit beside the list first; a phone goes straight to its page.
  const further = page.getByRole("link", { name: "Open visit" });
  const title = page.getByRole("heading", { level: 1, name: patient });
  await expect(further.or(title).first()).toBeVisible();
  if (await further.isVisible()) await further.click();
  await expect(title).toBeVisible();
  await expect(page.getByRole("main")).toContainText(reference);
}
