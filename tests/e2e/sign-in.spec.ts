import { expect, test } from "@playwright/test";
import { signIn, USERS } from "./helpers";

// Sign-in by path (PLAN.md §5b): the independent path signs in with Google, using a Gmail address; the school path
// keeps the email link and Google. Google's own page can't be driven in tests, so these check TierUp's side.

test("the general login offers Google and the email link", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
});

test("the independent login offers Google only, also on the way in from the site's Find a tutor link", async ({ page }) => {
  for (const path of ["/login?path=independent", "/onboarding?role=learner&path=independent"]) {
    await page.goto(path); // signed out, onboarding sends you to /login with it as the callback
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
    await expect(page.getByText("Use your Gmail account.")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveCount(0);
  }
});

test("an email link is turned away for an account on the independent path", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(USERS.arun);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page).toHaveURL(/error=use_google/);
  await expect(page.locator("main").getByRole("alert")).toContainText("signs in with Google");
});

test("choosing the independent path in onboarding asks for Google with Gmail first", async ({ page, baseURL }) => {
  await signIn(page, baseURL, `no.gmail.${Date.now()}@yahoo.test`);
  await page.goto("/onboarding?role=learner&path=independent");
  await page.locator("main").getByRole("button", { name: "Next", exact: true }).click(); // role step
  await expect(page.getByText("The independent path uses Google sign-in with a Gmail address.")).toBeVisible();
  await expect(page.locator("main").getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await page.locator("main").getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("Continue with Google first");
});

test("with a Gmail login linked, onboarding shows it and goes on", async ({ page, baseURL }) => {
  await signIn(page, baseURL, `with.gmail.${Date.now()}@yahoo.test`, { gmail: "with.gmail@gmail.com" });
  await page.goto("/onboarding?role=learner&path=independent");
  await page.locator("main").getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("✓ Signed in with Google as with.gmail@gmail.com.")).toBeVisible();
  await page.locator("main").getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByRole("heading", { name: "About you" })).toBeVisible();
});

test("a school account adding the independent path in Settings is asked to link Gmail first", async ({ page, baseURL }) => {
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Your privacy choices" }), async (d) => {
    await d.getByRole("button", { name: "Save my choices" }).click();
  });
  await signIn(page, baseURL, "jordan.l@lincoln-hs.test");
  await page.goto("/settings");
  await page.getByRole("button", { name: "Add the independent path" }).click();
  const box = page.locator("#paths");
  await expect(box.getByText("The independent path uses Google sign-in with a Gmail address.")).toBeVisible();
  await expect(box.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(box.getByRole("button", { name: "Add path" })).toBeDisabled();
});
