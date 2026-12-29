import { expect, test as base } from "@playwright/test";

/**
 * Fails a test on any console error or uncaught page error.
 *
 * One exception: on GitHub Pages a deep link without a static file (e.g. /chat/<id>) is served by
 * 404.html with HTTP status 404, and Chrome logs "Failed to load resource" for that document
 * before any script runs. The SPA then renders normally, so that single browser message, for that
 * document URL only, is not counted.
 */
export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      const spaFallbacks = new Set<string>();
      page.on("response", (res) => {
        if (res.status() === 404 && res.request().isNavigationRequest()) spaFallbacks.add(res.url());
      });
      page.on("console", (msg) => {
        if (msg.type() !== "error") return;
        if (msg.text().startsWith("Failed to load resource") && spaFallbacks.has(msg.location().url)) return;
        errors.push(msg.text());
      });
      page.on("pageerror", (err) => errors.push(err.message));
      await use(errors);
      expect(errors, "console errors").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
