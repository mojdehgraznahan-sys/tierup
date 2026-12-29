import { expect, test, type Page } from "@playwright/test";
import { db, signIn, USERS } from "./helpers";

// Signing out for real: "✕ Exit" on sign-up and "Sign out" in the account menu end the session, clear the
// Learner/Tutor and path cookies, and throw away saved onboarding drafts on this browser.

const DRAFT = /^tierup-onboarding:/;
const draftKeys = (page: Page) => page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("tierup-onboarding:")));
const cookieNames = async (page: Page) => (await page.context().cookies()).map((c) => c.name);

test("Exit asks first; cancelling keeps you signed in with your answers", async ({ page, baseURL }) => {
  await signIn(page, baseURL, `exit.cancel.${Date.now()}@lincoln-hs.test`);
  await page.goto("/onboarding");
  await page.locator("main label", { hasText: "I need help" }).first().click();

  page.once("dialog", (d) => {
    expect(d.message()).toContain("Leave sign-up?");
    void d.dismiss();
  });
  await page.getByRole("button", { name: "✕ Exit" }).click();

  await expect(page).toHaveURL(/\/onboarding/);
  await expect(page.locator("main h2").first()).toHaveText("How will you use TierUp?");
  expect(await draftKeys(page)).toHaveLength(1);
  expect(await cookieNames(page)).toContain("authjs.session-token");
});

test("Exit signs you out, clears the draft, and lets you log in with another account", async ({ page, baseURL }) => {
  const user = await signIn(page, baseURL, `exit.leave.${Date.now()}@lincoln-hs.test`);
  await page.goto("/onboarding");
  await page.locator("main label", { hasText: "I need help" }).first().click();
  await page.locator("main").getByRole("button", { name: "Next", exact: true }).click();
  await expect.poll(() => draftKeys(page)).toEqual([expect.stringMatching(DRAFT)]);

  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "✕ Exit" }).click();

  await expect(page).toHaveURL(`${baseURL}/`);
  expect(await draftKeys(page)).toEqual([]);
  expect(await cookieNames(page)).not.toContain("authjs.session-token");
  expect(await db.session.count({ where: { userId: user.id } })).toBe(0);

  // Before, a signed-in visitor who hadn't finished sign-up was sent straight back to onboarding from here.
  await page.getByRole("link", { name: "Log in" }).first().click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();

  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fonboarding/);
});

test("Exit from staff sign-up goes back to the For schools page, signed out", async ({ page, baseURL }) => {
  await signIn(page, baseURL, `exit.staff.${Date.now()}@lincoln-hs.test`);
  await page.goto("/onboarding/staff");

  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "✕ Exit" }).click();

  await expect(page).toHaveURL(`${baseURL}/for-schools`);
  expect(await cookieNames(page)).not.toContain("authjs.session-token");
});

test("Sign out in the account menu clears the session, mode and path cookies, and drafts", async ({ page, baseURL }) => {
  await signIn(page, baseURL, USERS.alex);
  const token = (await page.context().cookies()).find((c) => c.name === "authjs.session-token")!.value;
  const url = baseURL ?? "http://localhost:3210";
  await page.context().addCookies([
    { name: "tierup-mode", value: "learner", url },
    { name: "tierup-path", value: "independent", url },
  ]);
  // The one-time "Your privacy choices" prompt: answer it whenever it shows.
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Your privacy choices" }), async (d) => {
    await d.getByRole("button", { name: "Save my choices" }).click();
  });
  await page.goto("/home");
  // A draft another account left on this browser.
  await page.evaluate(() => window.localStorage.setItem("tierup-onboarding:someone.else@lincoln-hs.test", "{}"));

  await page.getByLabel("Account menu").click();
  await page.getByRole("button", { name: "Sign out" }).click();

  await expect(page).toHaveURL(`${baseURL}/`);
  const names = await cookieNames(page);
  for (const c of ["authjs.session-token", "tierup-mode", "tierup-path"]) expect(names).not.toContain(c);
  expect(await draftKeys(page)).toEqual([]);
  expect(await db.session.count({ where: { sessionToken: token } })).toBe(0);
});
