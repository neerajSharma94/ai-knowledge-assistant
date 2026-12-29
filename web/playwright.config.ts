import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a live API (mock-LLM mode, real ingestion worker) on :8500.
 * The web app is served by `vite preview` on :3500 unless something is already listening there
 * (for example the Docker Compose stack). Locally the installed Chrome is used; CI uses the
 * Playwright-managed Chromium.
 */
const isCI = !!process.env.CI;
const channel = isCI ? undefined : "chrome";

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  fullyParallel: false,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3500",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "npm run build && npm run preview -- --strictPort",
        url: "http://localhost:3500",
        reuseExistingServer: !isCI,
        timeout: 180_000,
      },
  projects: [
    {
      name: "desktop",
      testIgnore: /mobile\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], channel, viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      testMatch: /mobile\.spec\.ts/,
      use: { ...devices["Pixel 7"], channel },
    },
  ],
});
