import { defineConfig, devices } from "@playwright/test";

const port = 6206;
const url = `http://localhost:${port}`;
const isCI = process.env["CI"] !== undefined;

export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e-output",
  forbidOnly: isCI,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: url,
    trace: isCI ? "retain-on-failure" : "off",
  },
  projects: [
    { name: "warm-up", testMatch: "*.setup.ts" },
    { name: "chromium", dependencies: ["warm-up"] },
  ],
  webServer: {
    command: `pnpm exec storybook dev --ci --no-open --exact-port --port ${port}`,
    url: `${url}/index.json`,
    reuseExistingServer: !isCI,
  },
});
