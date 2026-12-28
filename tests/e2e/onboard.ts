import { expect, test, type Page } from "@playwright/test";

// Drives the sign-up wizard step by step, the way a person would (shared by the onboarding and volunteer specs).

/**
 * How to answer the wizard. `paid` is the independent tutor's "How you'll tutor" choice: left out, they stay a
 * volunteer only (the default); "direct" or "stripe" also turns on paid tutoring at $20/hr, paid that way.
 */
export type Answers = { role: "learner" | "tutor"; path: "school" | "independent"; paid?: "direct" | "stripe" };

/** Set when the profile step showed as three short phone screens (1af). */
let sawProfileScreens = false;
export const profileScreens = { reset: () => void (sawProfileScreens = false), seen: () => sawProfileScreens };

/** Fills the current step. Returns false if the heading isn't one we know. */
export async function fillStep(page: Page, a: Answers): Promise<string> {
  const h2 = (await page.locator("main h2").first().innerText()).trim();
  const main = page.locator("main");
  // Chips read "✓ Name" once picked, and some start picked: select it if it isn't already.
  const chip = (name: string) => ({
    click: async () => {
      const c = main.getByRole("button", { name: new RegExp(`^(✓ )?${name}$`) }).first();
      if ((await c.getAttribute("aria-pressed")) !== "true") await c.click();
    },
  });
  const radioCard = (text: string) => main.locator("label", { hasText: text }).first();

  if (h2 === "How will you use TierUp?") await radioCard(a.role === "tutor" ? "I want to tutor" : "I need help").click();
  else if (/^How do you want to (tutor|get help)\?$/.test(h2)) await radioCard(a.path === "school" ? "Through my school" : "On my own").click();
  else if (h2 === "About you") {
    await page.getByLabel("First name").fill("Eve");
    await page.getByLabel("Last name").fill("Ender");
    await page.getByLabel("Date of birth").fill("2009-05-01"); // 17: parent consent applies
    await page.getByLabel("Grade").selectOption({ index: 2 });
    await page.getByLabel("City").fill("Vienna");
    await page.getByLabel("State").selectOption("VA");
  } else if (h2 === "Which school do you go to?") {
    await page.getByLabel("First name").fill("Eve");
    await page.getByLabel("Last name").fill("Ender");
    await page.getByLabel("School", { exact: true }).selectOption({ label: "Lincoln High School (Demo)" });
    await page.getByLabel("Grade").selectOption({ index: 2 });
  } else if (/^What (can you teach|do you need help with)\?$/.test(h2)) {
    await chip("Algebra II").click();
    if (a.role === "tutor" && a.path === "school") await page.getByLabel("Teacher email for Algebra II").fill("ms.ortiz@lincoln-hs.test");
  } else if (h2 === "Create your tutor profile") {
    // On phones the step is three short screens (wireframe 1af): "Profile 1 / 3" … "3 / 3".
    const paged = (await main.getByText("Profile 1 / 3").count()) > 0;
    sawProfileScreens ||= paged;
    const nextScreen = async (n: number) => {
      if (!paged) return;
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(main.getByText(`Profile ${n} / 3`)).toBeVisible();
    };
    await page.getByLabel("Name shown to learners").fill("Eve E.");
    if (a.path === "independent") await page.getByLabel("City or area").fill("Vienna, VA");
    if (paged) await expect(page.getByLabel("Headline")).toBeHidden();
    await nextScreen(2);
    await page.getByLabel("Headline").fill("Algebra that finally clicks");
    await page.getByLabel("About you").fill("I aced Algebra II last year and I like explaining it one step at a time, with lots of practice.");
    await nextScreen(3);
    await chip("Step by step").click();
    await expect(main.getByLabel("Preview of your tutor card")).toBeVisible();
  } else if (h2 === "When are you free at school?") {
    await chip("Lunch").click();
    if (a.role === "tutor") await chip("Library").click();
  } else if (h2 === "Where and when do you want to meet?") {
    await main.locator("label.seg-opt", { hasText: "Both" }).click();
    // Libraries within 10 miles of an address (the fake geocoder knows Fairfax ZIP codes).
    await page.getByLabel("Where are you starting from?").fill("22124");
    await main.getByRole("button", { name: "Find libraries" }).click();
    await main.getByRole("button", { name: /^Oakton Library · / }).click();
    await chip("Evenings").click();
  } else if (h2 === "How you'll tutor") {
    // Volunteer tutoring is ticked by default.
    if (a.paid) {
      await radioCard("Paid tutoring").click();
      await page.getByLabel("Hourly rate (USD)").fill("20");
      if (a.paid === "stripe") {
        await radioCard("Through TierUp, with Stripe").click();
        await radioCard("Directly, parent to parent").click(); // off: Stripe only
      }
    }
  } else if (h2 === "Parent or guardian consent") {
    await page.getByLabel("Parent email").fill(`parent.${Date.now()}@gmail.test`);
  } else {
    throw new Error(`Unknown onboarding step: "${h2}"`);
  }
  return h2;
}

export async function onboard(page: Page, a: Answers) {
  test.setTimeout(120_000);
  await page.goto("/onboarding");
  const seen: string[] = [];
  for (let i = 0; i < 12 && new URL(page.url()).pathname === "/onboarding"; i++) {
    const h2 = await fillStep(page, a);
    seen.push(h2);
    await page.getByRole("button", { name: /^(Next|Finish|Save profile & continue)/ }).click();
    // Either the next step's heading or a new page.
    await expect
      .poll(async () => new URL(page.url()).pathname !== "/onboarding" || (await page.locator("main h2").first().innerText({ timeout: 1000 }).catch(() => "")) !== h2, {
        // The dev server compiles each page the first time it's opened, which is slow while other tests run.
        timeout: 45_000,
      })
      .toBe(true);
    const error = page.locator("main [role=alert]");
    if (await error.count()) throw new Error(`Step "${h2}" refused: ${await error.first().innerText()}`);
  }
  expect(new URL(page.url()).pathname).not.toBe("/onboarding");
  return seen;
}
