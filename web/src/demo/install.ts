/**
 * Entry point of the static demo build (VITE_DEMO=1). Routes the app's `/api/...` fetches to the
 * in-browser backend, mounts the demo banner and wires "Reset demo data". Not part of the
 * production bundle: main.tsx only imports this module when VITE_DEMO is set at build time.
 */
import { mountBanner } from "./banner";
import { handle, resumeIngestion, setRealFetch } from "./handlers";
import { loadState, resetDemo } from "./store";

export const DEMO_RESET_EVENT = "footnote:demo-reset";

export function installDemo(): void {
  const original = window.fetch.bind(window);
  setRealFetch(original);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, location.origin);
    if (url.origin === location.origin && url.pathname.startsWith("/api/")) {
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      return handle(method, url, init);
    }
    return original(input, init);
  };

  window.addEventListener(DEMO_RESET_EVENT, () => {
    void resetDemo().then(() => location.assign(`${import.meta.env.BASE_URL}chat`));
  });

  mountBanner(() => window.dispatchEvent(new Event(DEMO_RESET_EVENT)));
  void loadState().then(resumeIngestion);
}
