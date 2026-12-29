import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke tests for the static GitHub Pages demo (VITE_DEMO=1): no backend, no API key.
 * By default the demo is built and served by `vite preview` under its Pages base path on :3501.
 * Set DEMO_BASE_URL to run the same checks against a deployed copy, for example
 * DEMO_BASE_URL=https://neerajsharma94.github.io/ai-knowledge-assistant/ npm run e2e:demo
 */
const isCI = !!process.env.CI;
const channel = isCI ? undefined : "chrome";
const local = "http://localhost:3501/ai-knowledge-assistant/";
const baseURL = process.env.DEMO_BASE_URL ?? local;

export default defineConfig({
  testDir: "./e2e-demo",
  timeout: 60_000,
  fullyParallel: false,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["list"], ["html", { open: "never", outputFolder: "playwright-report-demo" }]] : [["list"]],
  outputDir: "test-results-demo",
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: process.env.DEMO_BASE_URL
    ? undefined
    : {
        command: "npm run build:demo && npm run preview:demo",
        url: local,
        reuseExistingServer: !isCI,
        timeout: 180_000,
      },
  projects: [
    { name: "desktop", testIgnore: /mobile/, use: { ...devices["Desktop Chrome"], channel, viewport: { width: 1440, height: 900 } } },
    { name: "mobile", testMatch: /mobile/, use: { ...devices["Pixel 7"], channel } },
  ],
});
