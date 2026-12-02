import { defineConfig } from "@playwright/test";

const baseURL = process.env.MICROPIN_TEST_BASE_URL ?? "http://127.0.0.1:5175";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/board-fixture*.pw.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL,
    browserName: "chromium",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  webServer: process.env.MICROPIN_TEST_BASE_URL
    ? undefined
    : {
        command: "bun run dev:web --port 5175 --strictPort --bypass-lock",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
      },
});
