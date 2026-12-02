import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Public site, variant A (INDEPENDENT_PATH=on). Checks from the public-site handoff, prompt 5.

const SIZES = [
  { name: "phone", width: 375, height: 667 },
  { name: "desktop", width: 1280, height: 900 },
];
const PAGES = ["/", "/for-schools", "/pricing", "/waitlist"];

async function text(page: Page) {
  return (await page.locator("main").innerText()).replace(/\s+/g, " ");
}

for (const size of SIZES) {
  test.describe(`${size.name} (${size.width}px)`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    for (const path of PAGES) {
      test(`${path} has no axe violations`, async ({ page }) => {
        await page.goto(path);
        const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
      });
    }
  });
}

test("phone: the headline fits in 3 lines and the first path card starts on the first screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/");
  const h1 = await page.locator("h1").boundingBox();
  const lineHeight = await page.locator("h1").evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  expect(Math.round(h1!.height / lineHeight)).toBeLessThanOrEqual(3);
  const card = await page.locator(".pcard").first().boundingBox();
  expect(card!.y).toBeLessThan(667);
});

test("phone menu works from the keyboard and closes on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Menu" });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Close" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "For schools" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(button).toBeFocused();
  await expect(page.getByRole("navigation", { name: "Menu" })).toBeHidden();
});

test("landing: both path cards link to the right onboarding", async ({ page }) => {
  await page.goto("/");
  const links = {
    "Get help": "/onboarding?role=learner&path=school",
    "Tutor for service hours": "/onboarding?role=tutor&path=school",
    "Find a tutor": "/onboarding?role=learner&path=independent",
    "Become a tutor": "/onboarding?role=tutor&path=independent",
    "Join the waitlist": "/waitlist",
  };
  for (const [name, href] of Object.entries(links)) {
    await expect(page.getByRole("link", { name, exact: true }).first()).toHaveAttribute("href", href);
  }
});

test("copy audit: the school path never mentions online; nothing promises a private address", async ({ page }) => {
  await page.goto("/");
  const school = await page.locator(".pc-g").innerText();
  expect(school).not.toMatch(/online|Google Meet/i);
  const schoolSteps = await page.locator(".col-g").innerText();
  expect(schoolSteps).not.toMatch(/online|Google Meet/i);
  expect(await text(page)).not.toMatch(/at (your|their|someone's) home(?! )/i);

  await page.goto("/for-schools");
  expect(await text(page)).not.toMatch(/online|Google Meet/i);
});

test("for schools: Talk to us emails info@tieruplearning.org", async ({ page }) => {
  await page.goto("/for-schools");
  const links = page.locator('a[href^="mailto:"]');
  await expect(links.first()).toHaveAttribute("href", /^mailto:info@tieruplearning\.org\?subject=/);
});

test("pricing: the example is worked out from the fee settings", async ({ page }) => {
  await page.goto("/pricing");
  // Two examples: through TierUp (price + service fee) and paid directly (+ the $1 booking fee).
  const card = page.locator(".bk").first();
  await expect(card).toContainText("Example: 60 minutes at $20/hr, through TierUp");
  await expect(card).toContainText("$20.00");
  await expect(card).toContainText("$1.50");
  await expect(card).toContainText("$21.50");
  await expect(card).toContainText("The tutor receives $18.00 after TierUp's 10% fee, paid out through Stripe.");
  const direct = page.locator(".bk").nth(1);
  await expect(direct).toContainText("Or pay the tutor's family directly");
  await expect(direct).toContainText("$20.00");
  await expect(direct).toContainText("TierUp booking fee (card, at booking)");
  await expect(direct).toContainText("$1.00");
  await expect(page.locator(".pc-p")).toContainText("from $10/hr");
});
