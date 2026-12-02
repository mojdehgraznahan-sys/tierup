import { expect, test } from "@playwright/test";
import { db, signIn } from "./helpers";
import { onboard, profileScreens, type Answers } from "./onboard";

// The four sign-ups (SPEC §2): learner and tutor, on the school and the independent path, from a fresh account
// through the wizard to the first signed-in page. Each step is recognised by its heading and filled in the way
// a person would; the database then has to agree.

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
    // Volunteer (the default) plus paid tutoring, paid directly between families.
    paid: "direct",
    steps: [
      "How will you use TierUp?",
      "How do you want to tutor?",
      "About you",
      "What can you teach?",
      "Create your tutor profile",
      "Where and when do you want to meet?",
      "How you'll tutor",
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
      expect(user.independentTutor).toMatchObject({ volunteerOn: true, paidOn: true, payDirectOn: true, payStripeOn: false, baseRateCents: 2000, formats: ["online", "in_person"] });
    }
  });
}

test.describe("on a phone (375px)", () => {
  test.use({ viewport: { width: 375, height: 740 } });

  test("onboarding: an independent tutor, with the profile as three short screens (1af)", async ({ page, baseURL }) => {
    const email = `tutor.phone.${Date.now()}@gmail.test`;
    await signIn(page, baseURL, email, { gmail: email.replace(/@.*/, "@gmail.com") });
    profileScreens.reset();
    const steps = await onboard(page, { role: "tutor", path: "independent" });
    expect(profileScreens.seen()).toBe(true);
    expect(steps).toContain("Create your tutor profile");
    const user = await db.user.findUniqueOrThrow({ where: { email }, include: { tutorProfiles: true } });
    expect(user.tutorProfiles).toMatchObject([{ path: "independent", completeness: 100 }]);
  });
});
