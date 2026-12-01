import { defineConfig, devices } from "@playwright/test";

// End-to-end checks in a real browser (tests/e2e). Two servers, because the public site has two variants:
//   "paid"   INDEPENDENT_PATH=on   (landing variant A, Pricing)
//   "school" independent path off  (landing variant B)
// Run: npm run test:e2e   (needs the local Postgres from `npm run db:start`)
const server = (port: number, independent: boolean) => ({
  command: `npx next dev -p ${port}`,
  port,
  reuseExistingServer: !process.env.CI,
  timeout: 120_000,
  // Each server builds into its own folder: two `next dev` processes sharing .next get in each other's way.
  env: {
    INDEPENDENT_PATH: independent ? "on" : "off",
    SCHOOL_ONLINE: "",
    PARENT_CONSENT: "",
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_DIST_DIR: independent ? ".next-e2e-paid" : ".next-e2e-school",
  },
});

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
  webServer: [server(3210, true), server(3211, false)],
  projects: [
    { name: "paid", use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3210" }, testIgnore: /school-only/ },
    { name: "school", use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3211" }, testMatch: /school-only/ },
  ],
});
