import { expect, test, type Browser } from "@playwright/test";
import { db, expectNoAxeViolations, signIn, USERS } from "./helpers";

// Libraries near an address (PLAN-nearby-libraries.md), in Settings › Where & when. The e2e servers use the fake
// geocoder, which knows Fairfax ZIP codes and towns, and a few places elsewhere (Austin, TX).

async function as(browser: Browser, baseURL: string | undefined, email: string, opts: { width?: number; geo?: { latitude: number; longitude: number } } = {}) {
  const context = await browser.newContext({
    viewport: { width: opts.width ?? 1280, height: 900 },
    ...(opts.geo ? { geolocation: opts.geo, permissions: ["geolocation"] } : {}),
  });
  const page = await context.newPage();
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Your privacy choices" }), async (d) => {
    await d.getByRole("button", { name: "Save my choices" }).click();
  });
  await signIn(page, baseURL, email);
  return page;
}

test("a tutor finds libraries near a ZIP code, sees 'none nearby' elsewhere, and saves a new one", async ({ browser, baseURL }) => {
  const page = await as(browser, baseURL, USERS.arun);
  await page.goto("/settings#where-we-meet");
  const section = page.locator("#where-we-meet");
  await section.locator("label.seg-opt", { hasText: "Both" }).click();

  const where = section.getByLabel("Where are you starting from?");
  await where.fill("Austin, TX");
  await section.getByRole("button", { name: "Find libraries" }).click();
  await expect(section.getByText("No TierUp libraries within 10 miles of there yet.", { exact: false })).toBeVisible();

  await where.fill("nowhere-at-all-zzz");
  await where.press("Enter");
  await expect(section.getByText("We couldn't find that address.", { exact: false })).toBeVisible();

  await where.fill("22180");
  await section.getByRole("button", { name: "Find libraries" }).click();
  const patrick = section.getByRole("button", { name: /^(✓ )?Patrick Henry Library · \d+(\.\d)? mi$/ });
  await expect(patrick).toBeVisible();
  // Arun's Oakton Library, picked at sign-up, stays picked (it's within 10 miles of Vienna, so it's in the list).
  await expect(section.getByRole("button", { name: /Oakton Library · / })).toHaveAttribute("aria-pressed", "true");
  await patrick.click();
  await expect(patrick).toHaveAttribute("aria-pressed", "true");
  await section.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  const arun = () => db.user.findUniqueOrThrow({ where: { email: USERS.arun }, include: { places: { include: { place: true } }, independentTutor: true } });
  await expect.poll(async () => (await arun()).places.map((p) => p.place.name).sort()).toEqual(["Oakton Library", "Patrick Henry Library"]);
  expect((await arun()).independentTutor!.formats).toEqual(["online", "in_person"]);
});

test("'Use my location' lists the libraries nearest the browser's location", async ({ browser, baseURL }) => {
  // Reston Regional Library.
  const page = await as(browser, baseURL, USERS.arun, { geo: { latitude: 38.9617, longitude: -77.3584 } });
  await page.goto("/settings#where-we-meet");
  const section = page.locator("#where-we-meet");
  await section.locator("label.seg-opt", { hasText: "Both" }).click();
  await section.getByRole("button", { name: "Use my location" }).click();
  const first = section.getByRole("button", { name: / · \d+(\.\d)? mi$/ }).first();
  await expect(first).toHaveText(/^(✓ )?Reston Regional Library · 0(\.0)? mi$/);
});

test("phone (375px): the search and results have no accessibility problems", async ({ browser, baseURL }) => {
  const page = await as(browser, baseURL, USERS.arun, { width: 375 });
  await page.goto("/settings#where-we-meet");
  const section = page.locator("#where-we-meet");
  await section.locator("label.seg-opt", { hasText: "Both" }).click();
  await section.getByLabel("Where are you starting from?").fill("22124");
  await section.getByRole("button", { name: "Find libraries" }).click();
  await expect(section.getByRole("button", { name: /^(✓ )?Oakton Library · / })).toBeVisible();
  await expectNoAxeViolations(page);
});
