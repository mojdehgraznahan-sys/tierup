import { test } from "@playwright/test";
import { db, signIn, USERS } from "./helpers";

// Screenshots of the main screens at phone and desktop width, for comparing against the prototype (QA.md).
// Off by default; run with a folder to write to:
//   SCREENS_DIR=/tmp/tierup-screens npx playwright test tests/e2e/screens.spec.ts --project=paid
const DIR = process.env.SCREENS_DIR;
test.skip(!DIR, "Set SCREENS_DIR to take screenshots");

const idOf = async (email: string) => (await db.user.findUniqueOrThrow({ where: { email } })).id;
const threadOf = async (email: string, where: object = {}) =>
  (await db.thread.findFirstOrThrow({ where: { OR: [{ learner: { email } }, { tutor: { email } }], session: { isNot: null }, ...where }, orderBy: { lastMessageAt: "desc" } })).id;

for (const [size, viewport] of [
  ["375", { width: 375, height: 812 }],
  ["1280", { width: 1280, height: 900 }],
] as const) {
  test(`screens at ${size}px`, async ({ page, baseURL }) => {
    await page.setViewportSize(viewport);
    test.setTimeout(180_000);
    const shots: [string, string, string][] = [
      ["alex", "school-home", "/path?to=school&next=/home"],
      ["alex", "school-find", "/find"],
      ["alex", "school-profile", `/tutors/${await idOf(USERS.maya)}`],
      ["alex", "school-book", `/tutors/${await idOf(USERS.maya)}/book`],
      ["alex", "school-session", `/sessions/${await threadOf(USERS.alex, { path: "school" })}`],
      ["taylor", "indep-home", "/home"],
      ["taylor", "indep-find", "/find?path=independent"],
      ["taylor", "indep-profile", `/tutors/${await idOf(USERS.arun)}?path=independent`],
      ["taylor", "indep-book", `/tutors/${await idOf(USERS.arun)}/book?path=independent`],
      ["taylor", "indep-session", `/sessions/${await threadOf(USERS.taylor)}`],
      ["maya", "school-dashboard", "/path?to=school&next=/dashboard"],
      ["arun", "indep-dashboard", "/dashboard"],
      ["ortiz", "staff-log", "/staff?tab=log"],
      ["safety", "safety-ids", "/safety?tab=ids"],
    ];
    let signedInAs = "";
    for (const [who, name, path] of shots) {
      if (who !== signedInAs) {
        await page.context().clearCookies();
        await signIn(page, baseURL, USERS[who as keyof typeof USERS]);
        signedInAs = who;
      }
      await page.goto(path);
      await page.waitForLoadState("networkidle").catch(() => {});
      // The one-time privacy prompt only answers itself on an action, so answer it before the picture.
      const privacy = page.getByRole("dialog", { name: "Your privacy choices" });
      if (await privacy.isVisible()) await privacy.getByRole("button", { name: "Save my choices" }).click();
      await page.screenshot({ path: `${DIR}/${size}-${name}.png`, fullPage: true });
    }
  });
}
