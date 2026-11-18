import { defineConfig, devices } from "@playwright/test";
import { WEB_URL } from "./e2e/env";

/**
 * Browser smoke suite (T-023, D-029). Runs against servers that are already up (`pnpm dev`, db seeded);
 * it starts nothing. URLs come from the repo-root `.env` or `E2E_WEB_URL` / `E2E_API_URL` (see `e2e/env.ts`).
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e-spec.ts",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // `next dev` compiles a route on its first visit, and with every worker opening new routes at once a navigation or
  // a toast can take longer than the 5 s default (T-2134).
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  outputDir: "./test-results",
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
