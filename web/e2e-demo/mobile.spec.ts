import { expect, test } from "./consoleGuard";

test("phone layout: banner, chips and a replayed answer", async ({ page }) => {
  await page.goto("chat");
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  await expect(page.getByText("Ask your documents anything")).toBeInViewport();
  await page.getByRole("button", { name: "What happens if I exceed the API rate limit?", exact: true }).click();
  const answer = page.getByTestId("assistant-message").last();
  await expect(answer).toHaveAttribute("data-status", "complete", { timeout: 20_000 });
  await expect(answer).toContainText("HTTP 429");
  const box = await page.locator("body").boundingBox();
  expect(box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});
