import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vitest/config";
import { contentSecurityPolicy, pagesHeaders } from "./headers";

// sync-core is used from source, so editing it needs no separate build.
const syncCore = fileURLToPath(new URL("../sync-core/src/index.ts", import.meta.url));

const headers: Plugin = {
  name: "pages-headers",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "_headers", source: pagesHeaders(process.env.VITE_API_URL) });
  },
};

export default defineConfig({
  plugins: [react(), headers],
  resolve: { alias: { "@workout-tracker/sync-core": syncCore } },
  server: {
    port: 5173,
    // In development the API runs on localhost:8080. Through this proxy the browser sees one
    // origin, so the Origin header is dropped: the API's CORS check is for deployed origins.
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET ?? "http://localhost:8080",
        configure: (proxy) => proxy.on("proxyReq", (request) => request.removeHeader("origin")),
      },
    },
  },
  // `vite preview` sends the deployed policy, so a build can be checked against it locally.
  preview: { headers: { "Content-Security-Policy": contentSecurityPolicy(process.env.VITE_API_URL) } },
  build: { target: "es2022", sourcemap: true },
  test: {
    environment: "happy-dom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
  },
});
