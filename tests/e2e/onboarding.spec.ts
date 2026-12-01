import { expect, test, type Page } from "@playwright/test";
import { db, signIn } from "./helpers";

// The four sign-ups (SPEC §2): learner and tutor, on the school and the independent path, from a fresh account
// through the wizard to the first signed-in page. Each step is recognised by its heading and filled in the way
// a person would; the database then has to agree.

type Answers = { role: "learner" | "tutor"; path: "school" | "independent" };

/** Set when the profile step showed as three short phone screens (1af). */
let sawProfileScreens = false;

/** Fills the current step. Returns false if the heading isn't one we know. */
async function fillStep(page: Page, a: Answers): Promise<string> {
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
    await chip("Oakton Library").click();
    await chip("Evenings").click();
  } else if (h2 === "Your rate and how you get paid") {
    await page.getByLabel("Hourly rate (USD)").fill("20");
    await radioCard("Bank account").click();
  } else if (h2 === "Parent or guardian consent") {
    await page.getByLabel("Parent email").fill(`parent.${Date.now()}@gmail.test`);
  } else {
    throw new Error(`Unknown onboarding step: "${h2}"`);
  }
  return h2;
}

async function onboard(page: Page, a: Answers) {
  test.setTimeout(120_000);
  await page.goto("/onboarding");
  const seen: string[] = [];
  for (let i = 0; i < 12 && new URL(page.url()).pathname === "/onboarding"; i++) {
    const h2 = await fillStep(page, a);
    seen.push(h2);
    await page.getByRole("button", { name: /^(Next|Finish|Save profile & continue)/ }).click();
    // Either the next step's heading or a new page.
    await expect
      .poll(async () => new URL(page.url()).pathname !== "/onboarding" || (await page.locator("main h2").first().innerText().catch(() => "")) !== h2, {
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

const CASES: (Answers & { steps: string[] })[] = [
  { role: "learner", path: "school", steps: ["How will you use TierUp?", "How do you want to get help?", "Which school do you go to?", "What do you need help with?", "When are you free at school?"] },
  {
    role: "tutor",
    path: "school",
    steps: ["How will you use TierUp?", "How do you want to tutor?", "Which school do you go to?", "What can you teach?", "Create your tutor profile", "When are you free at school?"],
  },
  {
    role: "learner",
    path: "independent",
    steps: ["How will you use TierUp?", "How do you want to get help?", "About you", "What do you need help with?", "Where and when do you want to meet?", "Parent or guardian consent"],
  },
  {
    role: "tutor",
    path: "independent",
    steps: [
      "How will you use TierUp?",
      "How do you want to tutor?",
      "About you",
      "What can you teach?",
      "Create your tutor profile",
      "Where and when do you want to meet?",
      "Your rate and how you get paid",
      "Parent or guardian consent",
    ],
  },
];

for (const c of CASES) {
  test(`onboarding: ${c.role} on the ${c.path} path`, async ({ page, baseURL }) => {
    const email = `${c.role}.${c.path}.${Date.now()}@${c.path === "school" ? "lincoln-hs.test" : "gmail.test"}`;
    // The independent path signs in with a Gmail Google login (PLAN.md §5b).
    await signIn(page, baseURL, email, c.path === "independent" ? { gmail: email.replace(/@.*/, "@gmail.com") } : {});
    expect(await onboard(page, c)).toEqual(c.steps);

    const user = await db.user.findUniqueOrThrow({ where: { email }, include: { paths: true, tutorProfiles: true, independentTutor: true, places: true } });
    expect(user.onboardedAt).not.toBeNull();
    expect(user.roles).toContain(c.role);
    expect(user.paths.map((p) => [p.role, p.path])).toEqual([[c.role, c.path]]);
    if (c.role === "tutor") expect(user.tutorProfiles).toMatchObject([{ path: c.path, completeness: 100, headline: "Algebra that finally clicks" }]);
    if (c.role === "tutor" && c.path === "school") expect(user.schoolSpaces).toEqual(["Library"]);
    if (c.path === "independent") expect(user.places.length).toBe(1);
    if (c.role === "tutor" && c.path === "independent") {
      expect(user.independentTutor).toMatchObject({ baseRateCents: 2000, formats: ["online", "in_person"] });
    }
  });
}

test.describe("on a phone (375px)", () => {
  test.use({ viewport: { width: 375, height: 740 } });

  test("onboarding: an independent tutor, with the profile as three short screens (1af)", async ({ page, baseURL }) => {
    const email = `tutor.phone.${Date.now()}@gmail.test`;
    await signIn(page, baseURL, email, { gmail: email.replace(/@.*/, "@gmail.com") });
    sawProfileScreens = false;
    const steps = await onboard(page, { role: "tutor", path: "independent" });
    expect(sawProfileScreens).toBe(true);
    expect(steps).toContain("Create your tutor profile");
    const user = await db.user.findUniqueOrThrow({ where: { email }, include: { tutorProfiles: true } });
    expect(user.tutorProfiles).toMatchObject([{ path: "independent", completeness: 100 }]);
  });
});
