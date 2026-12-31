/**
 * ADR 0049: a hospital's own link signs a patient up with that hospital. The
 * account itself is made by Cognito, which is not part of these journeys, so
 * this ends where the account would be sent.
 */

import { expect, test } from "@playwright/test";

import { API } from "../playwright.config";

test("a join link names its hospital, and a wrong one signs nobody up", async ({ page }) => {
  const { joinCode } = (await (await fetch(`${API}/local/ready`)).json()) as { joinCode: string };
  await page.goto(`/join/${joinCode.toLowerCase()}`);
  await expect(page.getByText("Your account will be with Practice Hospital.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Google/ })).toHaveCount(0);
  await page.getByLabel("Given name").fill("Brice");
  await page.getByLabel("Family name").fill("Tagne");
  await page.getByLabel("Date of birth").fill("02/04/1990");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  await expect(page.getByText("Your account will be with Practice Hospital.")).toBeVisible();

  // From the sign-in page, a new account still joins the hospital of the link.
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", `/join/${joinCode.toLowerCase()}`);

  await page.goto("/join/NOBODYS2");
  await expect(page.getByRole("heading", { name: "This link does not work" })).toBeVisible();
  await expect(page.getByLabel("Given name")).toHaveCount(0);
});
