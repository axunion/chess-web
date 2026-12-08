import { defineConfig, devices } from "@playwright/test";

const ci = !!process.env.CI;

// Runs locally with `pnpm test:e2e` and in .github/workflows/ci.yml.
export default defineConfig({
  testDir: "./e2e",
  forbidOnly: ci,
  // The HTML report (with traces) is uploaded as an artifact when the CI job fails.
  reporter: ci ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: ci ? "retain-on-failure" : "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm build && pnpm preview --port 4173",
    url: "http://localhost:4173",
    // CI must always test its own fresh build.
    reuseExistingServer: !ci,
  },
});
