/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiTarget = process.env.VITE_API_PROXY ?? "http://localhost:8500";
// `npm run build:demo` builds the backend-free demo for GitHub Pages (see src/demo).
const demo = process.env.VITE_DEMO === "1";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: demo ? "/ai-knowledge-assistant/" : "/",
  server: {
    port: 3500,
    // The demo links the original seed files from backend/seed/corpus for "Download original".
    fs: demo ? { allow: [".."] } : undefined,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
        // Keep Server-Sent Events flowing token by token instead of buffering.
        configure: (proxy) => {
          proxy.on("proxyRes", (proxyRes) => {
            if (proxyRes.headers["content-type"]?.includes("text/event-stream")) {
              proxyRes.headers["cache-control"] = "no-cache";
              proxyRes.headers["x-accel-buffering"] = "no";
            }
          });
        },
      },
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "markdown", test: /node_modules[\\/](react-markdown|remark-|micromark|mdast-|hast-|unified|unist-|vfile|property-information|decode-named|character-|space-separated|comma-separated|devlop|bail|trough|zwitch|ccount|markdown-table|longest-streak|estree-|html-url|trim-lines|is-plain-obj|style-to)/ },
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler|react-router|@tanstack)[\\/]/ },
          ],
        },
      },
    },
  },
  preview: {
    port: 3500,
    proxy: { "/api": { target: apiTarget, changeOrigin: true } },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
  },
});
