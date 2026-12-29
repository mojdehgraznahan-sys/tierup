import { expect, test, type Browser } from "@playwright/test";
import { db, expectNoAxeViolations, signIn, USERS } from "./helpers";

// Libraries near a ZIP code (PLAN-nearby-libraries.md §9), in Settings › Where & when, with the Census and IMLS
// data shipped with the app.

async function as(browser: Browser, baseURL: string | undefined, email: string, opts: { width?: number } = {}) {
  const context = await browser.newContext({ viewport: { width: opts.width ?? 1280, height: 900 } });
  const page = await context.newPage();
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Your privacy choices" }), async (d) => {
    await d.getByRole("button", { name: "Save my choices" }).click();
  });
  await signIn(page, baseURL, email);
  return page;
}

test("a tutor finds libraries near a ZIP code anywhere in the US, is told about a wrong one, and saves a pick", async ({ browser, baseURL }) => {
  const page = await as(browser, baseURL, USERS.arun);
  await page.goto("/settings#where-we-meet");
  const section = page.locator("#where-we-meet");
  await section.locator("label.seg-opt", { hasText: "Both" }).click();

  const zip = section.getByLabel("Your ZIP code");
  const find = section.getByRole("button", { name: "Find libraries" });
  // Only digits, and only 5 of them, can be searched.
  await zip.fill("2214");
  await expect(find).toBeDisabled();
  await zip.pressSequentially("x9");
  await expect(zip).toHaveValue("22149");

  await zip.fill("00000");
  await zip.press("Enter");
  await expect(section.getByText("We couldn't find that ZIP code.", { exact: false })).toBeVisible();

  await zip.fill("78701");
  await find.click();
  await expect(section.getByRole("button", { name: /^(✓ )?Austin Public Library · \d+(\.\d)? mi$/ })).toBeVisible();

  await zip.fill("22180");
  await find.click();
  const patrick = section.getByRole("button", { name: /^(✓ )?Patrick Henry Library · \d+(\.\d)? mi$/ });
  await expect(patrick).toBeVisible();
  // Arun's Oakton Library, picked at sign-up, stays picked (it's within 10 miles of Vienna, so it's in the list).
  await expect(section.getByRole("button", { name: /^(✓ )?Oakton Library · / })).toHaveAttribute("aria-pressed", "true");
  await patrick.click();
  await expect(patrick).toHaveAttribute("aria-pressed", "true");
  await section.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  const arun = () => db.user.findUniqueOrThrow({ where: { email: USERS.arun }, include: { places: { include: { place: true } }, independentTutor: true } });
  await expect.poll(async () => (await arun()).places.map((p) => p.place.name).sort()).toEqual(["Oakton Library", "Patrick Henry Library"]);
  expect((await arun()).independentTutor!.formats).toEqual(["online", "in_person"]);
});

test("phone (375px): the search and results have no accessibility problems", async ({ browser, baseURL }) => {
  const page = await as(browser, baseURL, USERS.arun, { width: 375 });
  await page.goto("/settings#where-we-meet");
  const section = page.locator("#where-we-meet");
  await section.locator("label.seg-opt", { hasText: "Both" }).click();
  await section.getByLabel("Your ZIP code").fill("22124");
  await section.getByRole("button", { name: "Find libraries" }).click();
  await expect(section.getByRole("button", { name: /^(✓ )?Oakton Library · / })).toBeVisible();
  await expectNoAxeViolations(page);
});
