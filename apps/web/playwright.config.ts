import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests against an isolated backend (port 8100, fresh SQLite DB) and `next dev` (port 3100).
 * Uses the locally installed Google Chrome (channel "chrome"), so no browser download is needed.
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://localhost:3100",
    channel: "chrome",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    acceptDownloads: true,
  },
  projects: [
    { name: "desktop", testIgnore: /responsive/, use: { viewport: { width: 1440, height: 900 } } },
    { name: "mobile", testMatch: /responsive/, dependencies: ["desktop"], use: { ...devices["Pixel 7"], channel: "chrome" } },
  ],
  webServer: [
    { command: "node e2e/start-backend.mjs", url: "http://127.0.0.1:8100/api/health", timeout: 180_000, reuseExistingServer: false, stdout: "ignore", stderr: "pipe" },
    { command: "npx next dev -p 3100", url: "http://localhost:3100/login", timeout: 240_000, reuseExistingServer: false, env: { BACKEND_URL: "http://127.0.0.1:8100" } },
  ],
});
