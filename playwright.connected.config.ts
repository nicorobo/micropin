import { defineConfig } from "@playwright/test";

const port = Number(process.env.MICROPIN_CONNECTED_PORT ?? 4319);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  outputDir: "test-results/connected",
  testDir: "./e2e",
  testMatch: "**/connected.pw.ts",
  workers: 1,
  use: { baseURL, trace: "retain-on-failure" },
  webServer: {
    command: "bun e2e/fixture-server.ts",
    url: `${baseURL}/api/health`,
    timeout: 30_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
