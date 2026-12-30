/**
 * The whole journeys (NFR-MNT-05): this website as it is published, in a real
 * browser, against the real services (tools/local_api.py). Nothing leaves this
 * computer, and every person is invented.
 *
 *     pnpm journeys
 *
 * ATRIA_PYTHON names the Python that has the backend installed, if it is not
 * the one called `python`.
 */

import { defineConfig } from "@playwright/test";

export const API = "http://127.0.0.1:8810";
const SITE = 5190;
// While writing a journey: leave the two servers of an earlier run open.
const reuseExistingServer = Boolean(process.env.ATRIA_KEEP);

export default defineConfig({
  testDir: "journeys",
  outputDir: "out/journeys",
  // The server holds one hospital, and a journey reads the same desk and queue.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: `http://localhost:${SITE}`,
    // The Chrome that is there already, so none is downloaded.
    channel: "chrome",
    locale: "en-GB",
    timezoneId: "Africa/Douala",
    actionTimeout: 30_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "computer", use: { viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true } },
  ],
  webServer: [
    {
      command: `"${process.env.ATRIA_PYTHON ?? "python"}" ../tools/local_api.py --port ${new URL(API).port}`,
      url: `${API}/local/ready`,
      // It lets midnight pass before it starts, so that a journey ends on the day it began.
      timeout: 30 * 60_000,
      reuseExistingServer,
    },
    {
      command: `vite build --outDir out/journeys-site --logLevel warn && vite preview --outDir out/journeys-site --port ${SITE} --strictPort`,
      url: `http://localhost:${SITE}`,
      timeout: 5 * 60_000,
      reuseExistingServer,
      env: {
        ATRIA_API_ORIGIN: API,
        ATRIA_API_STAGE: "",
        VITE_REGION: "us-east-1",
        VITE_USER_POOL_ID: "us-east-1_JOURNEYS",
        VITE_PATIENT_CLIENT_ID: "journeys-patient",
        VITE_STAFF_CLIENT_ID: "journeys-staff",
        VITE_AUTH_DOMAIN: "journeys.invalid",
        VITE_HOSPITAL_NAME: "",
      },
    },
  ],
});
