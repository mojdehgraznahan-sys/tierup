import { expect, test, type Page } from "@playwright/test";
import { db, expectNoAxeViolations, signIn, USERS } from "./helpers";

// The signed-in app, page by page, for each kind of user: no axe (WCAG 2.1 A/AA) violations, and at 375px
// nothing makes the page scroll sideways (PLAN.md M7: "Everything must work at 375px").

const SIZES = [
  { name: "phone", width: 375, height: 740 },
  { name: "desktop", width: 1280, height: 900 },
];

async function idOf(email: string) {
  return (await db.user.findUniqueOrThrow({ where: { email } })).id;
}

/** Pages per user. `/path?to=…&next=…` switches the active path first. */
async function pagesFor(who: keyof typeof USERS): Promise<string[]> {
  const maya = await idOf(USERS.maya);
  const arun = await idOf(USERS.arun);
  const thread = async (email: string) =>
    (await db.thread.findFirst({ where: { OR: [{ learner: { email } }, { tutor: { email } }], session: { isNot: null } }, orderBy: { lastMessageAt: "desc" } }))?.id;
  switch (who) {
    case "alex":
      return [
        "/path?to=school&next=/home",
        "/find",
        `/tutors/${maya}`,
        `/tutors/${maya}/book`,
        `/sessions/${await thread(USERS.alex)}`,
        "/settings",
      ];
    case "taylor":
      return ["/home", "/find?path=independent", `/tutors/${arun}?path=independent`, `/tutors/${arun}/book?path=independent`, `/sessions/${await thread(USERS.taylor)}`];
    case "maya":
      return ["/path?to=school&next=/dashboard", "/dashboard/profile", "/path?to=independent&next=/dashboard"];
    case "arun":
      return ["/dashboard", `/sessions/${await thread(USERS.arun)}`];
    case "ortiz":
      return ["/staff?tab=approvals", "/staff?tab=hours", "/staff?tab=reports", "/staff?tab=log", "/staff?tab=school"];
    case "safety":
      return ["/safety?tab=reviews", "/safety?tab=reports", "/safety?tab=ids", "/safety?tab=log"];
  }
}

async function noSidewaysScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll, `${page.url()} is ${scroll}px wide at ${client}px`).toBeLessThanOrEqual(client);
}

for (const size of SIZES) {
  test.describe(`${size.name} (${size.width}px)`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });
    for (const who of Object.keys(USERS) as (keyof typeof USERS)[]) {
      test(`${who}'s pages are accessible${size.name === "phone" ? " and fit" : ""}`, async ({ page, baseURL }) => {
        await signIn(page, baseURL, USERS[who]);
        for (const path of await pagesFor(who)) {
          const res = await page.goto(path);
          // Signed in, onboarded, and the page exists (not a redirect to /login or /onboarding, not a 404).
          expect(res?.status(), path).toBe(200);
          expect(new URL(page.url()).pathname, path).not.toMatch(/^\/(login|onboarding)/);
          await expect(page.locator("main h1").first()).toBeVisible();
          await expectNoAxeViolations(page);
          if (size.name === "phone") await noSidewaysScroll(page);
        }
      });
    }
  });
}

test("a new account's onboarding is accessible", async ({ page, baseURL }) => {
  await signIn(page, baseURL, `new.${Date.now()}@gmail.test`);
  await page.goto("/onboarding");
  await expectNoAxeViolations(page);
});
