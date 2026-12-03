import { expect, test, type Browser, type Page } from "@playwright/test";
import { db, signIn, USERS } from "./helpers";

// Production as decided 2026-12-02: the independent path on, with no Stripe (STRIPE_CONNECT off, no booking fee).
// Volunteers are free, paid tutors are paid family to family, and TierUp's Trust & Safety team approves tutors by hand.
// Nothing anyone sees may mention Stripe, card payments or ID checks.

const BANNED = /Stripe|ID-verified|ID-checked|ID check|Apple Pay|Google Pay|service fee/i;

async function as(browser: Browser, baseURL: string | undefined, email: string | null) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Your privacy choices" }), async (d) => {
    await d.getByRole("button", { name: "Save my choices" }).click();
  });
  if (email) await signIn(page, baseURL, email);
  return page;
}

async function bodyText(page: Page, path: string) {
  const res = await page.goto(path);
  expect(res?.status(), path).toBeLessThan(400);
  return (await page.locator("body").innerText()).replace(/\s+/g, " ");
}

test("public pages: no Stripe, no ID checks; Pricing is free or paid family to family", async ({ page }) => {
  for (const path of ["/", "/pricing", "/for-schools", "/waitlist"]) {
    expect(await bodyText(page, path), path).not.toMatch(BANNED);
  }
  const pricing = await bodyText(page, "/pricing");
  expect(pricing).toMatch(/Example: 60 minutes at \$20\/hr, paid directly/i);
  expect(pricing).toContain("TierUp doesn't handle the money");
  expect(pricing).not.toContain("through TierUp");
  expect(await bodyText(page, "/")).toContain("Every tutor is approved by TierUp.");
});

test("the app: tutor, learner and Trust & Safety screens never mention Stripe or ID checks", async ({ browser, baseURL }) => {
  const arun = await db.user.findUniqueOrThrow({ where: { email: USERS.arun } });

  const tutor = await as(browser, baseURL, USERS.arun);
  for (const path of ["/dashboard", "/dashboard/setup", "/settings"]) {
    expect(await bodyText(tutor, path), path).not.toMatch(BANNED);
  }
  expect(await bodyText(tutor, "/dashboard/setup")).toContain("Approved by TierUp");

  const learner = await as(browser, baseURL, USERS.taylor);
  for (const path of [`/tutors/${arun.id}?path=independent`, "/settings"]) {
    expect(await bodyText(learner, path), path).not.toMatch(BANNED);
  }

  const safety = await as(browser, baseURL, USERS.safety);
  const ids = await bodyText(safety, "/safety?tab=ids");
  expect(ids).toContain("New tutors");
  expect(ids).not.toMatch(/Stripe/);
});

test("Stripe's webhook isn't there without a Stripe key", async ({ request }) => {
  const res = await request.post("/api/stripe/webhook", { data: "{}", headers: { "stripe-signature": "t=1,v1=x" } });
  expect(res.status()).toBe(404);
});
