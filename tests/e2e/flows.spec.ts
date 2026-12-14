import { expect, test, type Browser, type Page } from "@playwright/test";
import { db, signIn, startIn, USERS } from "./helpers";

// The main flows end to end, in a real browser against the demo world (PLAN.md M7):
// a keyboard-only school booking and the teacher signing off its hours; a library booking with check-in from two
// browsers; an online booking whose learner reports a no-show and Trust & Safety refunds it; and Trust & Safety approving a new tutor.
// Payments use the in-memory fake's test-mode button; under-18 learners' parents pay from their emailed link.
test.describe.configure({ mode: "serial" });

const idOf = async (email: string) => (await db.user.findUniqueOrThrow({ where: { email } })).id;

async function as(browser: Browser, baseURL: string | undefined, email: string | null) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on("dialog", (d) => d.accept()); // confirm() before an action
  // The one-time "Your privacy choices" prompt: answer it (both choices are optional) whenever it shows.
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Your privacy choices" }), async (d) => {
    await d.getByRole("button", { name: "Save my choices" }).click();
  });
  if (email) await signIn(page, baseURL, email);
  return page;
}

/** The session panel's "Confirm it happened & review", answered `happened` (5 stars unless it's a no-show). */
async function confirmSession(page: Page, threadId: string, happened: "It happened" | "No-show") {
  await page.goto(`/sessions/${threadId}`);
  await page.getByRole("complementary", { name: "Session details" }).getByRole("button", { name: "Confirm it happened & review" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("label.seg-opt", { hasText: happened }).click();
  if (happened === "It happened") await dialog.getByRole("radio", { name: "5 stars: Excellent" }).click();
  await dialog.getByRole("button", { name: happened === "It happened" ? "Confirm & post review" : "Submit report" }).click();
  await expect(dialog).toBeHidden();
}

/** Picks a time on the independent booking page, holds it, and has the parent pay from their link. */
async function bookIndependent(browser: Browser, baseURL: string | undefined, learner: Page, format: "Online" | "Library", nth: number) {
  await learner.goto(`/tutors/${await idOf(USERS.arun)}/book?path=independent`);
  // Arun offers free sessions too (the panel's default); this flow is a paid one, through TierUp.
  await learner.locator("label.seg-opt", { hasText: /^Paid · / }).click();
  await learner.locator("label.seg-opt", { hasText: "Through TierUp" }).click();
  await learner.locator("label.seg-opt", { hasText: format }).click();
  await learner.locator("button.chip").nth(nth).click();
  await learner.waitForURL(/\/checkout\//);
  await expect(learner.getByRole("heading", { name: "Waiting for your parent" })).toBeVisible();
  const sessionId = new URL(learner.url()).pathname.split("/").pop()!;
  const { payToken } = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } });

  const parent = await as(browser, baseURL, null);
  await parent.goto(`/pay/${payToken}`);
  await parent.getByRole("button", { name: /\(test mode\)$/ }).click();
  await parent.waitForURL(/paid=1/);
  await expect(parent.getByText(/✓ Paid/)).toBeVisible();
  return { sessionId, parent };
}

test("school: keyboard-only booking, then the learner confirms and the teacher signs off the hours", async ({ browser, baseURL }) => {
  const alex = await as(browser, baseURL, USERS.alex);
  await alex.goto(`/path?to=school&next=/tutors/${await idOf(USERS.maya)}/book`);
  // Keyboard only: focus the first open time, pick it, then Tab to "Confirm booking" and press Enter.
  await alex.locator("[role=gridcell]:not([disabled])").first().focus();
  await alex.keyboard.press("Enter");
  await expect(alex.locator("[role=gridcell][aria-selected=true]")).toHaveCount(1);
  for (let i = 0; i < 12; i++) {
    await alex.keyboard.press("Tab");
    if ((await alex.evaluate(() => document.activeElement?.textContent)) === "Confirm booking") break;
  }
  await alex.keyboard.press("Enter");
  await alex.waitForURL(/\/booked\//);
  await expect(alex.getByText(/^Meet at .+ · Lincoln High School \(Demo\)$/)).toBeVisible();
  const sessionId = new URL(alex.url()).pathname.split("/").pop()!;
  expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).toMatchObject({ format: "in_person", locationKind: "school_space", path: "school" });

  // An hour later it's over: Alex confirms, and the hours go to the teacher.
  const s = await startIn(sessionId, -60);
  await confirmSession(alex, s.threadId, "It happened");
  expect((await db.hourLog.findUniqueOrThrow({ where: { sessionId } })).status).toBe("logged");

  const ortiz = await as(browser, baseURL, USERS.ortiz);
  await ortiz.goto("/staff?tab=hours");
  // This session's row: Maya and Alex, today, 45 min (the seed has older rows for them too).
  const day = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" }).format(s.startsAt).replace(",", "");
  const row = ortiz
    .locator("tr", { hasText: `${day} · 45 min` })
    .filter({ hasText: "Maya R." })
    .filter({ hasText: "Alex P." })
    .filter({ has: ortiz.getByRole("button", { name: "Approve" }) });
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(async () => (await db.hourLog.findUniqueOrThrow({ where: { sessionId } })).status).toBe("approved");
});

test("library: booked and paid by the parent, no Meet, and both check in from their own browsers", async ({ browser, baseURL }) => {
  const taylor = await as(browser, baseURL, USERS.taylor);
  const { sessionId, parent } = await bookIndependent(browser, baseURL, taylor, "Library", 0);
  await taylor.goto(`/checkout/${sessionId}`);
  await taylor.waitForURL(/\/booked\//);
  await expect(taylor.getByText("Meet at Oakton Library")).toBeVisible();
  await expect(taylor.getByRole("link", { name: "Directions" })).toHaveAttribute("href", /google\.com\/maps/);
  const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } });
  expect(s).toMatchObject({ format: "in_person", locationKind: "public_place", location: "Oakton Library", meetUrl: null, paymentStatus: "held" });

  // Starting in 5 minutes: check-in is open. Each side checks in from their own browser.
  await startIn(sessionId, 5);
  await taylor.reload();
  await taylor.getByRole("button", { name: "I'm here: check in" }).click();
  await expect(taylor.getByText(/✓ You checked in at/)).toBeVisible();
  const arun = await as(browser, baseURL, USERS.arun);
  await arun.goto(`/sessions/${s.threadId}`);
  const panel = arun.getByRole("complementary", { name: "Session details" });
  await expect(panel.getByText(/Taylor W\. checked in at/)).toBeVisible();
  await panel.getByRole("button", { name: "I'm here: check in" }).click();
  await expect(panel.getByText(/✓ You checked in at/)).toBeVisible();
  // The parent sees both check-ins on their payment link.
  await parent.reload();
  await expect(parent.getByText(/Taylor W\. checked in at/)).toBeVisible();
  await expect(parent.getByText(/Arun K\. checked in at/)).toBeVisible();
});

test("online: a Meet after payment; the learner reports a no-show and Trust & Safety refunds it", async ({ browser, baseURL }) => {
  const taylor = await as(browser, baseURL, USERS.taylor);
  const { sessionId } = await bookIndependent(browser, baseURL, taylor, "Online", 3);
  await taylor.goto(`/checkout/${sessionId}`);
  await taylor.waitForURL(/\/booked\//);
  await expect(taylor.getByText("One-time Google Meet created")).toBeVisible();
  const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } });
  expect(s.meetUrl).toMatch(/^https:\/\/meet\.google\.com\//);

  // It ended without the tutor: the learner says so, and the payment is held for review.
  await startIn(sessionId, -2 * s.durationMin);
  await confirmSession(taylor, s.threadId, "No-show");
  expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).paymentStatus).toBe("disputed");

  const safety = await as(browser, baseURL, USERS.safety);
  await safety.goto("/safety?tab=reviews");
  const card = safety.locator(".card", { hasText: "Taylor W. with Arun K." }).filter({ hasText: "No-show" }).first();
  await card.getByRole("button", { name: "Refund in full" }).click();
  await expect.poll(async () => (await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).paymentStatus).toBe("refunded");
});

test("Trust & Safety approves a new tutor, and they're listed", async ({ browser, baseURL }) => {
  const rosa = await db.user.findFirstOrThrow({ where: { name: "Rosa L." } });
  await db.independentTutorProfile.update({ where: { tutorId: rosa.id }, data: { idVerificationStatus: "pending" } });
  const safety = await as(browser, baseURL, USERS.safety);
  await safety.goto("/safety?tab=ids");
  const row = safety.locator("tr", { hasText: "Rosa L." });
  await expect(row.getByText("Waiting")).toBeVisible();
  await row.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(row.getByText("Approved · listed")).toBeVisible();
  expect((await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: rosa.id } })).idVerificationStatus).toBe("verified");
});
