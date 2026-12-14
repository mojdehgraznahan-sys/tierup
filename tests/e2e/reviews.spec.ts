import { expect, test, type Browser, type Page } from "@playwright/test";
import { db, signIn, USERS } from "./helpers";

// Ratings and reviews end to end (handoff v3, R3; PROMPTS_REVIEWS prompt 4 and PLAN.md §3 R3): Alex reviews Lena at
// school, and the profile, the stats, moderation and Lena's dashboard follow. Each flow books its own ended session.
test.describe.configure({ mode: "serial" });

const LENA = "lena.t@lincoln-hs.test";

async function as(browser: Browser, baseURL: string | undefined, email: string) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on("dialog", (d) => d.accept()); // window.confirm() before reporting, hiding and deleting
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Your privacy choices" }), async (d) => {
    await d.getByRole("button", { name: "Save my choices" }).click();
  });
  await signIn(page, baseURL, email);
  return page;
}

const user = (email: string) => db.user.findUniqueOrThrow({ where: { email } });

/** A school session between Alex and Lena that ended an hour ago, not confirmed yet. */
async function ended() {
  const [alex, lena, subject] = await Promise.all([user(USERS.alex), user(LENA), db.subject.findFirstOrThrow({ where: { name: "Algebra II" } })]);
  const thread = await db.thread.create({ data: { learnerId: alex.id, tutorId: lena.id, subjectId: subject.id, path: "school" } });
  const s = await db.tutoringSession.create({
    data: {
      threadId: thread.id, learnerId: alex.id, tutorId: lena.id, subjectId: subject.id, path: "school", format: "in_person",
      locationKind: "school_space", location: "Library", startsAt: new Date(Date.now() - 105 * 60000), durationMin: 45,
    },
  });
  return { threadId: thread.id, sessionId: s.id, lenaId: lena.id };
}

type Fill = { outcome?: "It happened" | "No-show"; stars?: number; comment?: string; tag?: string };

/** Answers "Confirm it happened & review" and waits for it to close. */
async function confirm(page: Page, threadId: string, f: Fill) {
  await page.goto(`/sessions/${threadId}`);
  await page.getByRole("complementary", { name: "Session details" }).getByRole("button", { name: "Confirm it happened & review" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("label.seg-opt", { hasText: f.outcome ?? "It happened" }).click();
  if (f.stars) await dialog.getByRole("radio", { name: new RegExp(`^${f.stars} stars?:`) }).click();
  if (f.tag) await dialog.getByRole("button", { name: f.tag, exact: true }).click();
  if (f.comment) await dialog.getByLabel("Comment (optional)").fill(f.comment);
  const label = f.outcome === "No-show" ? "Submit report" : f.stars || f.comment || f.tag ? "Confirm & post review" : "Confirm without a review";
  await dialog.getByRole("button", { name: label }).click();
  await expect(dialog).toBeHidden();
}

/** The profile's "Ratings & reviews": the average shown and the "{n} ratings · {m} comments" line. */
async function stats(page: Page, tutorId: string) {
  await page.goto(`/tutors/${tutorId}?at=${Date.now()}#reviews`); // a new URL each time, so it reloads
  const section = page.locator("#reviews");
  await expect(section).toBeVisible();
  const avg = (await section.locator("span.h").first().textContent())!.trim();
  const line = (await section.getByText(/ratings? · \d+ comments?$/).textContent())!;
  const [, ratings, comments] = line.match(/(\d+) ratings? · (\d+) comment/)!;
  return { avg, ratings: Number(ratings), comments: Number(comments), section };
}

let alex: Page;

test.beforeAll(async ({ browser, baseURL }) => {
  alex = await as(browser, baseURL, USERS.alex);
  await alex.goto("/path?to=school&next=/home");
});

test("1. stars only: the average and the count update", async () => {
  const s = await ended();
  const before = await stats(alex, s.lenaId);
  await confirm(alex, s.threadId, { stars: 3 });
  const after = await stats(alex, s.lenaId);
  expect(after.ratings).toBe(before.ratings + 1);
  expect(after.comments).toBe(before.comments);
  expect(after.avg).not.toBe(before.avg);
  const own = after.section.locator(".card").first();
  await expect(own.getByRole("img", { name: "3 out of 5 stars" })).toBeVisible();
  await expect(own.getByText(/^Your review · /)).toBeVisible();
});

test("2. a comment only: 'Comment only', and the average doesn't change", async () => {
  const s = await ended();
  const before = await stats(alex, s.lenaId);
  await confirm(alex, s.threadId, { comment: "Clear explanations, thanks Lena." });
  const after = await stats(alex, s.lenaId);
  expect(after).toMatchObject({ avg: before.avg, ratings: before.ratings, comments: before.comments + 1 });
  const own = after.section.locator(".card").first();
  await expect(own.getByText("Comment only")).toBeVisible();
  await expect(own.getByText("“Clear explanations, thanks Lena.”")).toBeVisible();
});

test("3. nothing filled in: confirmed, no review", async () => {
  const s = await ended();
  await confirm(alex, s.threadId, {});
  expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.sessionId } })).toMatchObject({ confirmation: "happened", status: "completed" });
  expect(await db.review.count({ where: { sessionId: s.sessionId } })).toBe(0);
});

test("4. a comment with a phone number: the number shows as [removed], and the rest and the stars post", async () => {
  const s = await ended();
  await confirm(alex, s.threadId, { stars: 5, comment: "Best tutor, text me at 571-555-0199" });
  await expect(alex.getByText(/We removed contact details from your comment\./)).toBeVisible();
  const after = await stats(alex, s.lenaId);
  const own = after.section.locator(".card").first();
  await expect(own.getByText("“Best tutor, text me at [removed]”")).toBeVisible();
  await expect(own.getByRole("img", { name: "5 out of 5 stars" })).toBeVisible();
  await expect(after.section).not.toContainText("571-555-0199");
});

test("5. a no-show: no review fields, and nothing posted", async () => {
  const s = await ended();
  const before = await stats(alex, s.lenaId);
  await confirm(alex, s.threadId, { outcome: "No-show" });
  expect(await db.review.count({ where: { sessionId: s.sessionId } })).toBe(0);
  expect((await stats(alex, s.lenaId)).ratings).toBe(before.ratings);
});

test("6. a second review on the same session is refused", async () => {
  const s = await ended();
  await confirm(alex, s.threadId, { stars: 4 });
  await alex.goto(`/sessions/${s.threadId}`);
  await expect(alex.getByRole("button", { name: "Confirm it happened & review" })).toHaveCount(0);
  const r = await db.review.findUniqueOrThrow({ where: { sessionId: s.sessionId } });
  await expect(db.review.create({ data: { sessionId: s.sessionId, learnerId: r.learnerId, tutorId: r.tutorId, path: "school", reviewerLabel: "x", stars: 1 } })).rejects.toThrow();
});

test("7. report, then a moderator hides it: it's gone, and the stats update", async ({ browser, baseURL }) => {
  const s = await ended();
  await confirm(alex, s.threadId, { stars: 1, comment: "Unhelpful and rude, reporting this" });
  const before = await stats(alex, s.lenaId);

  // Alex sees the review as theirs; another learner reports it from the profile.
  const jordan = await as(browser, baseURL, "jordan.l@lincoln-hs.test");
  await jordan.goto(`/tutors/${s.lenaId}#reviews`);
  const card = jordan.locator("#reviews .card", { hasText: "Unhelpful and rude, reporting this" });
  await card.getByRole("button", { name: "Report review" }).click();
  await expect(card.getByText("Reported")).toBeVisible();

  const ortiz = await as(browser, baseURL, USERS.ortiz);
  await ortiz.goto("/staff?tab=reports");
  const report = ortiz.locator(".card", { hasText: "Review reported" }).filter({ hasText: "Unhelpful and rude" }).first();
  await report.getByRole("button", { name: "Hide review" }).click();
  await expect(report.getByRole("button", { name: "Restore" })).toBeVisible();

  const after = await stats(alex, s.lenaId);
  expect(after.ratings).toBe(before.ratings - 1);
  await expect(after.section).not.toContainText("Unhelpful and rude");
});

test("8. the tutor accepts and replies: it shows on the profile and the learner's session panel", async ({ browser, baseURL }) => {
  const s = await ended();
  await confirm(alex, s.threadId, { stars: 5, comment: "Lena made the lab report easy." });

  const lena = await as(browser, baseURL, LENA);
  await lena.goto("/path?to=school&next=/dashboard");
  await expect(lena.getByRole("link", { name: /ratings: see your reviews$/ })).toBeVisible();
  const item = lena.getByRole("article").filter({ hasText: "“Lena made the lab report easy.”" });
  await item.getByRole("button", { name: "Accept" }).click();
  await expect(item.getByText("✓ Accepted by Lena T.")).toBeVisible();
  await item.getByRole("button", { name: "Reply", exact: true }).click();
  await item.getByLabel("Your reply (public)").fill("Thanks Alex! Bring the next one anytime.");
  await item.getByRole("button", { name: "Post reply" }).click();
  await expect(item.getByText("Thanks Alex! Bring the next one anytime.")).toBeVisible();

  const profile = await stats(alex, s.lenaId);
  const own = profile.section.locator(".card", { hasText: "Lena made the lab report easy." });
  await expect(own.getByText("✓ Accepted by Lena T.")).toBeVisible();
  await expect(own.getByText("Thanks Alex! Bring the next one anytime.")).toBeVisible();

  await alex.goto(`/sessions/${s.threadId}`);
  const panel = alex.getByRole("complementary", { name: "Session details" });
  await expect(panel.getByText("✓ Accepted by Lena T.")).toBeVisible();
  await expect(panel.getByText("Thanks Alex! Bring the next one anytime.")).toBeVisible();
});
