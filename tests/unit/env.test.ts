import { describe, expect, it } from "vitest";
import { productionEnvProblems } from "@/server/env";

const good = {
  DATABASE_URL: "postgresql://u:p@pooler.supabase.com:6543/postgres?pgbouncer=true",
  AUTH_SECRET: "x".repeat(44),
  AUTH_GOOGLE_ID: "id",
  AUTH_GOOGLE_SECRET: "secret",
  APP_URL: "https://tierup.app",
  EMAIL_FROM: "TierUp <noreply@tierup.app>",
  CRON_SECRET: "c".repeat(48),
  RESEND_API_KEY: "re_123",
  MEET_PROVIDER: "google",
  GOOGLE_SERVICE_ACCOUNT_KEY: "e30=",
  GOOGLE_MEET_ORGANIZER: "sessions@tierup.app",
};

describe("production env check", () => {
  it("accepts a complete configuration", () => {
    expect(productionEnvProblems(good)).toEqual([]);
  });

  it("flags missing email delivery, http URLs, short secrets and the fake Meet", () => {
    const problems = productionEnvProblems({ ...good, RESEND_API_KEY: "", APP_URL: "http://tierup.app", CRON_SECRET: "short", MEET_PROVIDER: "fake" });
    expect(problems.join("\n")).toMatch(/RESEND_API_KEY is missing/);
    expect(problems.join("\n")).toMatch(/APP_URL must start with https/);
    expect(problems.join("\n")).toMatch(/CRON_SECRET is too short/);
    expect(problems.join("\n")).toMatch(/MEET_PROVIDER must be "google"/);
  });

  it("allows plain http only for localhost", () => {
    expect(productionEnvProblems({ ...good, APP_URL: "http://localhost:3200" })).toEqual([]);
    expect(productionEnvProblems({ ...good, APP_URL: "http://localhost.evil.test" }).join()).toMatch(/https/);
  });

  it("allows explicit preview escapes", () => {
    expect(productionEnvProblems({ ...good, RESEND_API_KEY: "", ALLOW_CONSOLE_EMAIL: "true", MEET_PROVIDER: "fake", ALLOW_FAKE_MEET: "true" })).toEqual([]);
  });
});

describe("testing switches in production", () => {
  it("needs TierUp's Stripe key, its webhook secret and the encryption key once the independent path is on", () => {
    const problems = productionEnvProblems({ ...good, INDEPENDENT_PATH: "on" }).join("\n");
    expect(problems).toMatch(/STRIPE_SECRET_KEY is missing[\s\S]*STRIPE_WEBHOOK_SECRET is missing[\s\S]*DATA_ENCRYPTION_KEY is missing/);
    // No booking fee and no Stripe payouts: no card payments, so no publishable key and no Connect secret.
    expect(problems).not.toMatch(/NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY|STRIPE_CONNECT_WEBHOOK_SECRET/);
    const on = { ...good, INDEPENDENT_PATH: "on", STRIPE_SECRET_KEY: "sk", STRIPE_WEBHOOK_SECRET: "whsec", DATA_ENCRYPTION_KEY: "k".repeat(64) };
    expect(productionEnvProblems(on)).toEqual([]);
    // Turning the booking fee on needs the publishable key for the payment form.
    expect(productionEnvProblems({ ...on, BOOKING_FEE_CENTS: "100" }).join("\n")).toMatch(/NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is missing/);
    expect(productionEnvProblems({ ...on, BOOKING_FEE_CENTS: "100", NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk" })).toEqual([]);
  });

  it("STRIPE_CONNECT=on (paying through TierUp) also needs the Connect webhook secret and the independent path", () => {
    const on = { ...good, INDEPENDENT_PATH: "on", STRIPE_SECRET_KEY: "sk", NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk", STRIPE_WEBHOOK_SECRET: "whsec", DATA_ENCRYPTION_KEY: "k".repeat(64) };
    expect(productionEnvProblems({ ...on, STRIPE_CONNECT: "on" }).join("\n")).toMatch(/STRIPE_CONNECT_WEBHOOK_SECRET is missing/);
    expect(productionEnvProblems({ ...on, STRIPE_CONNECT: "on", STRIPE_CONNECT_WEBHOOK_SECRET: "whsec2" })).toEqual([]);
    expect(productionEnvProblems({ ...good, STRIPE_CONNECT: "on", STRIPE_CONNECT_WEBHOOK_SECRET: "whsec2" }).join("\n")).toMatch(/STRIPE_CONNECT=on needs INDEPENDENT_PATH=on/);
  });


  it("needs an API key for Claude summaries and refuses the fake one", () => {
    expect(productionEnvProblems({ ...good, AI_SUMMARIES: "claude" }).join("\n")).toMatch(/ANTHROPIC_API_KEY is missing/);
    expect(productionEnvProblems({ ...good, AI_SUMMARIES: "claude", ANTHROPIC_API_KEY: "sk-ant-x" })).toEqual([]);
    expect(productionEnvProblems({ ...good, AI_SUMMARIES: "fake" }).join("\n")).toMatch(/AI_SUMMARIES=fake/);
  });

  it("checks the transcript settings", () => {
    expect(productionEnvProblems({ ...good, TRANSCRIPTS: "on" }).join("\n")).toMatch(/TRANSCRIPT_STT=google/);
    expect(productionEnvProblems({ ...good, TRANSCRIPTS: "on", TRANSCRIPT_STT: "google" })).toEqual([]);
    expect(productionEnvProblems({ ...good, MEET_PROVIDER: "fake", ALLOW_FAKE_MEET: "true", GOOGLE_EDUCATION_SCHOOLS: "a.org=b@a.org" }).join("\n")).toMatch(/needs MEET_PROVIDER=google/);
    expect(productionEnvProblems({ ...good, TRANSCRIPT_ARCHIVE: "gs://bucket" }).join("\n")).toMatch(/ARCHIVE_SALT/);
  });
});
