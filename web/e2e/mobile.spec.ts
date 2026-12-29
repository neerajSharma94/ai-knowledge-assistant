import { expect, test } from "@playwright/test";

/** Phone layout: the sidebar collapses behind a menu button and the composer stays usable. */
test("mobile layout keeps navigation and the composer reachable", async ({ page }) => {
  await page.goto("/login");
  await page.getByTestId("login-email").fill("demo@footnote.dev");
  await page.getByTestId("login-password").fill("demo-password-1");
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/chat/);

  await expect(page.getByTestId("composer-input")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(page.getByTestId("new-conversation").last()).toBeVisible();
  await page.getByRole("link", { name: /documents/i }).last().click();
  await expect(page).toHaveURL(/\/documents/);
});
