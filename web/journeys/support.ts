/** Opening the website as somebody, without Cognito's own sign-in, which is not part of these journeys. */

import { type Browser, expect, type Page } from "@playwright/test";

import { API } from "../playwright.config";

export interface Someone {
  page: Page;
  /** As a list shows them: every patient has a name of their own. */
  name: string;
  /** What this person's pages were answered with, when it should never happen. */
  wrong: string[];
}

/** The hospital as it opened: nothing another journey booked, and nobody it left waiting. */
export async function startOver() {
  expect((await fetch(`${API}/local/start-over`, { method: "POST" })).status).toBe(200);
}

/** "patient" is a new one each time. A colleague is named as they sign in: "k.ngassa". */
export async function open(browser: Browser, who: string, place: string): Promise<Someone> {
  const answer = await fetch(`${API}/local/sign-in`, { method: "POST", body: JSON.stringify({ as: who }) });
  const { accessToken, personId, name } = (await answer.json()) as Record<"accessToken" | "personId" | "name", string>;
  const audience = who === "patient" ? "patient" : "staff";
  const context = await browser.newContext();
  // Where Amplify looks for a session: a colleague's lives in the tab, a patient's in the browser.
  await context.addInitScript(
    ({ audience, accessToken, personId }) => {
      localStorage.setItem("atria.audience", audience);
      const kept = audience === "staff" ? sessionStorage : localStorage;
      const at = `CognitoIdentityServiceProvider.journeys-${audience}.`;
      kept.setItem(`${at}LastAuthUser`, personId);
      for (const [name, value] of Object.entries({ accessToken, idToken: accessToken, clockDrift: "0" }))
        kept.setItem(`${at}${personId}.${name}`, value);
    },
    { audience, accessToken, personId },
  );
  const page = await context.newPage();
  const wrong: string[] = [];
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500 || response.status() === 400)
      wrong.push(`${response.status()} ${response.request().method()} ${response.url()}`);
  });
  await page.goto(place);
  return { page, name, wrong };
}

/** Back to a tab that was left: what it shows is read again at once, not within the half minute. */
export const looksAgain = ({ page }: Someone) => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));

export const nothingWrong = (...people: Someone[]) => expect(people.flatMap((p) => p.wrong)).toEqual([]);
