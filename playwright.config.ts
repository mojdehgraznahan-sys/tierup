import { defineConfig, devices } from "@playwright/test";
import { E2E_DB } from "./tests/e2e/db-url";

// End-to-end checks in a real browser (tests/e2e). Three servers:
//   "paid"      INDEPENDENT_PATH=on, with Stripe payouts and the $1 booking fee (landing variant A, Pricing, app flows)
//   "school"    independent path off  (landing variant B)
//   "no-stripe" INDEPENDENT_PATH=on with no Stripe at all: production as decided 2026-12-02
// Both use their own database, `tierup_e2e`, freshly demo-seeded by tests/e2e/global-setup.ts, so a run never
// touches the local `tierup` data. Stripe, Resend and Google are switched off: payments use the in-memory fake
// (with its one-click test payment), emails print to the server log, and Meets are fake.
// Run: npm run test:e2e   (needs the local Postgres from `npm run db:start`)
const server = (port: number, independent: boolean, stripe = independent) => ({
  command: `npx next dev -p ${port}`,
  port,
  reuseExistingServer: !process.env.CI,
  timeout: 120_000,
  // Each server builds into its own folder: two `next dev` processes sharing .next get in each other's way.
  // Empty strings win over .env (Next only fills in variables that aren't set).
  env: {
    INDEPENDENT_PATH: independent ? "on" : "off",
    STRIPE_CONNECT: stripe ? "on" : "",
    // The e2e flows check the $1 booking fee (production defaults to no fee for now).
    BOOKING_FEE_CENTS: stripe ? "100" : "0",
    SCHOOL_ONLINE: "",
    PARENT_CONSENT: "",
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_DIST_DIR: !independent ? ".next-e2e-school" : stripe ? ".next-e2e-paid" : ".next-e2e-nostripe",
    DATABASE_URL: E2E_DB,
    DIRECT_URL: E2E_DB,
    APP_URL: `http://localhost:${port}`,
    AUTH_URL: `http://localhost:${port}`,
    AUTH_TRUST_HOST: "true",
    STRIPE_SECRET_KEY: "",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "",
    STRIPE_WEBHOOK_SECRET: "",
    STRIPE_CONNECT_WEBHOOK_SECRET: "",
    RESEND_API_KEY: "",
    MEET_PROVIDER: "",
  },
});

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
  webServer: [server(3210, true), server(3211, false), server(3212, true, false)],
  projects: [
    { name: "paid", use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3210" }, testIgnore: /school-only|no-stripe/ },
    { name: "school", use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3211" }, testMatch: /school-only/ },
    { name: "no-stripe", use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3212" }, testMatch: /no-stripe/ },
  ],
});
