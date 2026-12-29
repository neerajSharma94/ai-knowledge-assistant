import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Regenerates the README screenshots from a freshly seeded stack:
 *   docker compose up -d && docker compose exec api python -m seed.seed --reset --conversations
 *   SCREENSHOTS=1 npx playwright test screenshots --project=desktop
 */
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/screenshots");
async function shot(page: Page, name: string) {
  await page.mouse.move(700, 880); // park the pointer away from tooltips
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(out, `${name}.png`), animations: "disabled", caret: "hide" });
}

test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to regenerate the README screenshots");
test.describe.configure({ mode: "serial" });

async function login(page: Page) {
  await page.goto("/login");
  await page.getByTestId("login-email").fill("demo@footnote.dev");
  await page.getByTestId("login-password").fill("demo-password-1");
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/chat/);
}

async function openConversation(page: Page, title: RegExp) {
  await page.getByRole("button", { name: title }).first().click();
  await expect(page.getByTestId("assistant-message").first()).toHaveAttribute("data-status", /complete|refused/);
}

test("login", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByTestId("login-submit")).toBeVisible();
  await shot(page, "login");
});

test("chat screens", async ({ page }) => {
  await login(page);
  await page.getByTestId("new-conversation").first().click();
  await expect(page.getByTestId("composer-input")).toBeVisible();
  await shot(page, "chat-empty");

  await page.getByTestId("composer-input").fill("/");
  await expect(page.getByRole("listbox", { name: "Commands" })).toBeVisible();
  await shot(page, "slash-commands");
  await page.getByTestId("composer-input").fill("");

  await openConversation(page, /Compare the parental leave/);
  await expect(page.getByTestId("tool-step").first()).toBeVisible();
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("main .overflow-y-auto")) el.scrollTop = 0;
  });
  await shot(page, "chat");

  await page.getByTestId("citation-chip").first().click();
  await expect(page.getByTestId("source-highlight")).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, "source");
  await page.keyboard.press("Escape");

  await openConversation(page, /rotate an API key/);
  await page.getByRole("button", { name: /Retrieval · \d+ passages/ }).first().click();
  await page.waitForTimeout(300);
  await shot(page, "retrieval-inspector");
});

test("workspace screens", async ({ page }) => {
  await login(page);
  await page.goto("/documents");
  await expect(page.getByTestId("doc-row").first()).toBeVisible();
  await shot(page, "documents");

  await page.goto("/usage");
  await expect(page.getByRole("heading", { name: /usage/i }).first()).toBeVisible();
  await page.waitForTimeout(500);
  await shot(page, "usage");

  await page.goto("/members");
  await expect(page.getByRole("heading", { name: /members/i }).first()).toBeVisible();
  await shot(page, "members");
});

test("dark mode and share page", async ({ page, browser }) => {
  await login(page);
  await openConversation(page, /hotel limit in London/);
  await page.getByRole("button", { name: "Share" }).click();
  const create = page.getByRole("button", { name: /create read-only link/i });
  if (await create.isVisible()) await create.click();
  const url = await page.getByLabel("Share link").inputValue();
  await page.keyboard.press("Escape");

  const anon = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pub = await anon.newPage();
  await pub.goto(url);
  await expect(pub.getByTestId("assistant-message").first()).toBeVisible();
  await shot(pub, "share");
  await anon.close();

  await page.evaluate(() => localStorage.setItem("footnote-theme", "dark"));
  await page.reload();
  await expect(page.getByTestId("assistant-message").first()).toBeVisible();
  await shot(page, "chat-dark");
  await page.evaluate(() => localStorage.setItem("footnote-theme", "light"));
});

test("mobile", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await login(page);
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: /vacation days/ }).first().click();
  await expect(page.getByTestId("assistant-message").first()).toHaveAttribute("data-status", /complete|refused/);
  await shot(page, "mobile-chat");
  await ctx.close();
});
