import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "./consoleGuard";

/**
 * The static demo end to end: auto sign-in, a replayed sample answer with a clickable citation,
 * a free-form question answered in the browser, an upload that becomes searchable, persistence
 * across a deep-link reload, the other pages, and "Reset demo data".
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const upload = path.join(here, "..", "e2e", "fixtures", "zephyr-freeze-policy.md");

test("sample answers, free-form answers, uploads, persistence and reset", async ({ page }) => {
  await page.goto("./");
  await expect(page).toHaveURL(/\/ai-knowledge-assistant\/chat$/);
  const banner = page.getByTestId("demo-banner");
  await expect(banner).toContainText("Live demo: runs entirely in your browser.");
  await expect(banner.getByRole("link", { name: "Run the full stack" })).toHaveAttribute("href", /github\.com\/neerajSharma94\/ai-knowledge-assistant/);

  // A sample question replays the answer recorded from the real pipeline, token by token.
  await page.getByRole("button", { name: "How many vacation days do new employees get?", exact: true }).click();
  const answer = page.getByTestId("assistant-message").last();
  await expect(answer).toHaveAttribute("data-status", "streaming");
  await expect(answer).toHaveAttribute("data-status", "complete", { timeout: 20_000 });
  await expect(answer).toContainText("22 days of paid vacation");
  await answer.getByTestId("citation-chip").first().click();
  await expect(page.getByTestId("source-drawer")).toBeVisible();
  await expect(page.getByTestId("source-highlight")).toContainText("22 days of paid vacation");
  await page.keyboard.press("Escape");
  const conversationUrl = page.url();

  // A free-form question is answered in the browser and labeled as such.
  await page.getByTestId("composer-input").fill("What is the on-call stipend?");
  await page.getByTestId("send-button").click();
  const live = page.getByTestId("assistant-message").last();
  await expect(live).toHaveAttribute("data-status", "complete", { timeout: 20_000 });
  await expect(live).toContainText("Demo mode extractive answer");
  await expect(live).toContainText("Extractive (in-browser)");
  await live.getByTestId("citation-chip").first().click();
  await expect(page.getByTestId("source-highlight")).toContainText(/stipend/i);
  await page.keyboard.press("Escape");

  // An uploaded Markdown file is chunked in the browser and becomes citable.
  await page.getByRole("link", { name: "Documents" }).first().click();
  await page.getByTestId("upload-input").setInputFiles(upload);
  const row = page.getByTestId("doc-row").filter({ hasText: "Zephyr Freeze Policy" });
  await expect(row.getByTestId("doc-status")).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
  await page.getByTestId("new-conversation").first().click();
  await page.getByTestId("composer-input").fill("How long does the Zephyr release freeze last?");
  await page.getByTestId("send-button").click();
  const zephyr = page.getByTestId("assistant-message").last();
  await expect(zephyr).toHaveAttribute("data-status", "complete", { timeout: 20_000 });
  await expect(zephyr).toContainText("nine calendar days");
  await zephyr.getByTestId("citation-chip").first().click();
  await expect(page.getByTestId("source-drawer")).toContainText("Zephyr Freeze Policy");
  await page.keyboard.press("Escape");

  // Deep link + reload: the route resolves under the base path and the conversation persisted.
  await page.goto(conversationUrl);
  await expect(page.getByTestId("assistant-message").first()).toContainText("22 days of paid vacation");
  await page.reload();
  await expect(page.getByTestId("assistant-message")).toHaveCount(2);

  // The other pages render from the in-browser data.
  await page.goto("usage");
  await expect(page.getByRole("heading", { name: "Usage" })).toBeVisible();
  await expect(page.getByText("Rated helpful")).toBeVisible();
  await page.goto("members");
  await expect(page.getByText("Leo Okafor")).toBeVisible();
  await page.goto("documents");
  await expect(page.getByTestId("doc-row")).toHaveCount(10);

  // Reset puts the demo back to its starting point.
  await banner.getByRole("button", { name: "Reset demo data" }).click();
  await expect(page).toHaveURL(/\/chat$/);
  await page.goto("documents");
  await expect(page.getByTestId("doc-row")).toHaveCount(9);
});

test("sharing works within the browser and the banner can be dismissed", async ({ page, context }) => {
  await page.goto("chat");
  await page.getByRole("button", { name: "Compare the parental leave policy and the sabbatical policy", exact: true }).click();
  const answer = page.getByTestId("assistant-message").last();
  await expect(answer).toHaveAttribute("data-status", "complete", { timeout: 20_000 });
  await expect(answer.getByTestId("tool-step")).toHaveCount(2);

  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("button", { name: /create read-only link/i }).click();
  const url = await page.getByLabel("Share link").inputValue();
  expect(url).toContain("/ai-knowledge-assistant/share/");
  const pub = await context.newPage();
  await pub.goto(url);
  await expect(pub.getByTestId("assistant-message").first()).toBeVisible();
  await pub.getByTestId("citation-chip").first().click();
  await expect(pub.getByTestId("source-highlight")).toBeVisible();
  await pub.close();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Dismiss demo notice" }).click();
  await expect(page.getByTestId("demo-banner")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("assistant-message").first()).toBeVisible();
  await expect(page.getByTestId("demo-banner")).toHaveCount(0);
});
