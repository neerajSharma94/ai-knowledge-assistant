import { expect, test } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Smoke test against a running stack in mock mode (no API key):
 * login → upload → ask → open the cited passage → share → read the public page.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, "fixtures", "zephyr-freeze-policy.md");

test("ask a question and land on the cited passage", async ({ page, browser }) => {
  await page.goto("/login");
  await page.getByTestId("login-email").fill("demo@footnote.dev");
  await page.getByTestId("login-password").fill("demo-password-1");
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/chat/);
  await expect(page.getByTestId("demo-badge").first()).toBeVisible();

  // Upload (a duplicate upload on re-runs is fine: the API returns the existing document).
  await page.goto("/documents");
  await page.getByTestId("upload-input").setInputFiles(fixture);
  const row = page.getByTestId("doc-row").filter({ hasText: "zephyr-freeze-policy" });
  await expect(row.getByTestId("doc-status")).toHaveAttribute("data-status", "ready", { timeout: 30_000 });

  // Ask.
  await page.getByTestId("new-conversation").first().click();
  await page.getByTestId("composer-input").fill("How long does the Zephyr release freeze last?");
  await page.getByTestId("send-button").click();
  const answer = page.getByTestId("assistant-message").last();
  await expect(answer).toHaveAttribute("data-status", "complete", { timeout: 45_000 });
  await expect(answer).toContainText("Zephyr");

  // Cited passage.
  await answer.getByTestId("citation-chip").first().click();
  await expect(page.getByTestId("source-drawer")).toBeVisible();
  await expect(page.getByTestId("source-highlight")).toBeVisible();
  await page.keyboard.press("Escape");

  // Share and open the public page in a fresh, logged-out context.
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("button", { name: /create read-only link/i }).click();
  const url = await page.getByLabel("Share link").inputValue();
  const anon = await browser.newContext();
  const pub = await anon.newPage();
  await pub.goto(url);
  await expect(pub.getByTestId("assistant-message").first()).toBeVisible();
  await pub.getByTestId("citation-chip").first().click();
  await expect(pub.getByTestId("source-highlight")).toBeVisible();
  await anon.close();
});
