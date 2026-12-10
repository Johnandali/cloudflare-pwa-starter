import { defineConfig, devices } from "@playwright/test";

// Dedicated ports so a stray `wrangler dev` on 8787 is never mistaken for the Access mock.
const PORT = Number(process.env.PREVIEW_PORT || 8807);

export default defineConfig({
  testDir: "./test",
  testMatch: "*.spec.js",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "on-first-retry",
  },
  webServer: {
    // Access mock: app on PORT, team login on PORT + 1 (see test/preview-server.mjs).
    command: `node test/preview-server.mjs`,
    env: { PORT: String(PORT) },
    url: `http://127.0.0.1:${PORT}/launch.html`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
