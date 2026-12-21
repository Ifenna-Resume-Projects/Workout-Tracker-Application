import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// sync-core is used from source, so editing it needs no separate build.
const syncCore = fileURLToPath(new URL("../sync-core/src/index.ts", import.meta.url));

export default defineConfig({
  plugins: [react()],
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
  build: { target: "es2022", sourcemap: true },
  test: {
    environment: "happy-dom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
  },
});
