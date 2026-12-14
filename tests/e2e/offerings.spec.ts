import { expect, test, type Browser, type Page } from "@playwright/test";
import { db, signIn, startIn } from "./helpers";
import { onboard } from "./onboard";

// Offerings on the independent path, end to end (FEATURE_SPEC 2026-12-02, PROMPTS.md prompt 6):
// 1. a new tutor onboards without paid tutoring: listed as a volunteer, booked for free, confirmed, and the hours
//    are in the volunteer log PDF;
// 2. the tutor turns on paid, Direct only: a learner under 18 books paid-direct, the parent pays the $1 fee on
//    TierUp's account and gets the payment instructions; the learner never sees them;
// 3. Stripe: while it's pending only Free and Direct are offered; once ready, "Through TierUp" appears, and a Stripe
//    booking holds the payment and releases it on confirmation;
// 4. guards: turning off the last offering, or the last way to get paid, is refused;
// 5. a Venmo handle in chat is removed and creates a Trust & Safety report;
// 6. cancelling a direct booking 24 h or more ahead refunds the $1 fee.
// The payments fake lives inside the server, so "Stripe ready" is set in the database (as the account.updated
// webhook would). The payout transfer itself is covered by tests/integration/earnings.test.ts.
test.describe.configure({ mode: "serial" });

async function as(browser: Browser, baseURL: string | undefined, email: string | null, gmail = false) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on("dialog", (d) => d.accept());
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Your privacy choices" }), async (d) => {
    await d.getByRole("button", { name: "Save my choices" }).click();
  });
  if (email) await signIn(page, baseURL, email, gmail ? { gmail: email.replace(/@.*/, "@gmail.com") } : {});
  return page;
}

/** A fresh learner on the independent path, free every evening; under 18 with an approved parent when `minor`. */
async function newLearner(browser: Browser, baseURL: string | undefined, minor = false) {
  const email = `off.learner.${Date.now()}.${Math.floor(Math.random() * 1e6)}@gmail.test`;
  await db.user.create({
    data: {
      email, name: "Lee Learner", emailVerified: new Date(), roles: ["learner"], onboardedAt: new Date(), formats: ["online"],
      birthDate: new Date(minor ? "2011-05-05T00:00:00Z" : "2000-01-01T00:00:00Z"), timeZone: "America/New_York", city: "Fairfax", region: "VA",
      paths: { create: { role: "learner", path: "independent" } },
      windows: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 15 * 60, endMinute: 23 * 60 })) },
      consent: minor ? { create: { parentEmail: `parent.${email}`, token: `t-${Date.now()}-${Math.random()}`, status: "approved", decidedAt: new Date() } } : undefined,
    },
  });
  return { page: await as(browser, baseURL, email, true), email };
}

async function book(learner: Page, tutorId: string, choice: { paid?: "direct" | "stripe" } = {}) {
  await learner.goto(`/tutors/${tutorId}/book?path=independent`);
  await learner.locator("label.seg-opt", { hasText: "Online" }).click();
  if (choice.paid) {
    const type = learner.locator("label.seg-opt", { hasText: /^Paid · / });
    if (await type.count()) await type.click();
    const how = learner.locator("label.seg-opt", { hasText: choice.paid === "stripe" ? "Through TierUp" : "Directly" });
    if (await how.count()) await how.click();
  }
  await learner.locator("button.chip").first().click();
}

async function confirmSession(page: Page, threadId: string, happened: "It happened" | "No-show") {
  await page.goto(`/sessions/${threadId}`);
  await page.getByRole("complementary", { name: "Session details" }).getByRole("button", { name: "Confirm it happened & review" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("label.seg-opt", { hasText: happened }).click();
  if (happened === "It happened") await dialog.getByRole("radio", { name: "5 stars: Excellent" }).click();
  await dialog.getByRole("button", { name: happened === "It happened" ? "Confirm & post review" : "Submit report" }).click();
  await expect(dialog).toBeHidden();
}

const sessionId = (page: Page) => new URL(page.url()).pathname.split("/").pop()!;

let tutor: { page: Page; id: string; consentToken: string } | null = null;

test("1. a new tutor without paid tutoring is a volunteer: booked for free, confirmed, and in the log PDF", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const email = `off.tutor.${Date.now()}@gmail.test`;
  const page = await as(browser, baseURL, email, true);
  await onboard(page, { role: "tutor", path: "independent" }); // "How you'll tutor": volunteer only (the default)
  const user = await db.user.findUniqueOrThrow({ where: { email }, include: { consent: true } });
  expect(await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: user.id } })).toMatchObject({ volunteerOn: true, paidOn: false });
  // The parent approves, and Trust & Safety verifies the ID: listed right away.
  await db.parentConsent.update({ where: { studentId: user.id }, data: { status: "approved", decidedAt: new Date() } });
  await db.independentTutorProfile.update({ where: { tutorId: user.id }, data: { idVerificationStatus: "verified" } });
  tutor = { page, id: user.id, consentToken: user.consent!.token };

  const { page: learner } = await newLearner(browser, baseURL);
  await learner.goto("/path?to=independent&next=/find?free=1");
  await expect(learner.locator("article", { hasText: "Eve E." }).first().getByText("Free", { exact: true })).toBeVisible();
  await book(learner, user.id);
  await learner.getByRole("button", { name: "Confirm booking" }).click();
  await learner.waitForURL(/\/booked\//);
  await expect(learner.getByText("Free · volunteer tutor")).toBeVisible();
  const s = await startIn(sessionId(learner), -120);
  await confirmSession(learner, s.threadId, "It happened");
  expect(await db.volunteerHourEntry.count({ where: { sessionId: s.id } })).toBe(1);
  const pdf = await page.request.get("/api/volunteer-log");
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await db.volunteerLogExport.findFirstOrThrow({ where: { tutorId: user.id }, orderBy: { createdAt: "desc" } })).sessionCount).toBe(1);
});

test("2. paid, Direct only: the parent pays the $1 fee and gets the instructions; the learner never sees them", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  expect(tutor).not.toBeNull();
  // The tutor turns on paid sessions (Directly is on by default) at $20/hr from the dashboard.
  await tutor!.page.goto("/path?to=independent&next=/dashboard");
  await tutor!.page.locator("label", { hasText: "Paid sessions" }).first().click();
  await tutor!.page.getByLabel("Hourly rate (USD)").fill("20");
  await tutor!.page.getByRole("button", { name: "Turn on paid sessions" }).click();
  await expect.poll(async () => (await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: tutor!.id } })).paidOn).toBe(true);
  // Under 18: the tutor's parent adds the payment instructions from their consent link.
  const parent = await as(browser, baseURL, null);
  await parent.goto(`/consent/${tutor!.consentToken}`);
  await parent.getByLabel("How families can pay").fill("Venmo @the-ender-family");
  await parent.getByRole("button", { name: "Save instructions" }).click();
  await expect(parent.getByText("✓ Saved")).toBeVisible();

  const { page: learner } = await newLearner(browser, baseURL, true);
  await book(learner, tutor!.id, { paid: "direct" });
  await expect(learner.getByText(/paid to Eve E\.'s family/)).toBeVisible();
  await learner.getByRole("button", { name: "Send to my parent to approve" }).click();
  await learner.waitForURL(/\/checkout\//);
  const id = sessionId(learner);
  const row = await db.tutoringSession.findUniqueOrThrow({ where: { id } });
  expect(row).toMatchObject({ payMethod: "direct", bookingFeeCents: 100, bookingFeeStatus: "pending", paymentRef: null });

  // The learner's parent acknowledges, pays the $1 booking fee, and sees the instructions.
  const learnerParent = await as(browser, baseURL, null);
  await learnerParent.goto(`/pay/${row.payToken}`);
  await learnerParent.locator("label", { hasText: "understand this payment is between our families" }).click();
  await learnerParent.getByRole("button", { name: "Continue" }).click();
  await learnerParent.getByRole("button", { name: /Pay \$1\.00 booking fee & book \(test mode\)/ }).click();
  await learnerParent.waitForURL(/paid=1/);
  await expect(learnerParent.getByText("Venmo @the-ender-family")).toBeVisible();
  expect(await db.tutoringSession.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "confirmed", bookingFeeStatus: "paid", directAckBy: "parent" });
  // The learner's booked page never shows them.
  await learner.goto(`/booked/${id}`);
  await expect(learner.getByText(/Pay directly · \$20/)).toBeVisible();
  await expect(learner.getByText("Venmo @the-ender-family")).toHaveCount(0);
});

test("3. Stripe: pending offers only Free and Direct; once ready, Through TierUp holds and releases the payment", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  expect(tutor).not.toBeNull();
  await db.independentTutorProfile.update({ where: { tutorId: tutor!.id }, data: { payStripeOn: true, payoutAccountRef: `acct_e2e_${Date.now()}`, payoutsEnabled: false } });
  const { page: learner } = await newLearner(browser, baseURL);
  await learner.goto(`/tutors/${tutor!.id}/book?path=independent`);
  await learner.locator("label.seg-opt", { hasText: /^Paid · / }).click();
  await expect(learner.locator("label.seg-opt", { hasText: "Through TierUp" })).toHaveCount(0);

  // Stripe approved (what account.updated records): "Through TierUp" appears.
  await db.independentTutorProfile.update({ where: { tutorId: tutor!.id }, data: { payoutsEnabled: true, payoutLast4: "4821" } });
  await book(learner, tutor!.id, { paid: "stripe" });
  await learner.waitForURL(/\/checkout\//);
  await learner.getByRole("button", { name: /\(test mode\)$/ }).click();
  await learner.waitForURL(/\/booked\//);
  const id = sessionId(learner);
  expect(await db.tutoringSession.findUniqueOrThrow({ where: { id } })).toMatchObject({ payMethod: "stripe", paymentStatus: "held" });
  const s = await startIn(id, -120);
  await confirmSession(learner, s.threadId, "It happened");
  expect((await db.tutoringSession.findUniqueOrThrow({ where: { id } })).paymentStatus).toBe("captured");
});

test("4. guards: the last offering, and the last way to get paid, can't be turned off", async () => {
  expect(tutor).not.toBeNull();
  const page = tutor!.page;
  // Paid only via Stripe, then try to turn Stripe off too.
  await db.independentTutorProfile.update({ where: { tutorId: tutor!.id }, data: { volunteerOn: false, paidOn: true, payDirectOn: false, payStripeOn: true } });
  await page.goto("/path?to=independent&next=/dashboard");
  await page.locator("label", { hasText: "Through TierUp (Stripe)" }).first().click();
  await expect(page.getByRole("alert").filter({ hasText: "Pick at least one way to get paid." })).toBeVisible();
  await page.locator("label", { hasText: /^Paid sessions/ }).first().click();
  await expect(page.getByRole("alert").filter({ hasText: "Keep at least one on. To stop tutoring for now, pause your profile." })).toBeVisible();
  await db.independentTutorProfile.update({ where: { tutorId: tutor!.id }, data: { volunteerOn: true, payDirectOn: true } });
});

test("5. a Venmo handle in chat is removed and creates a Trust & Safety report", async ({ browser, baseURL }) => {
  expect(tutor).not.toBeNull();
  const thread = await db.thread.findFirstOrThrow({ where: { tutorId: tutor!.id, path: "independent" }, orderBy: { createdAt: "desc" } });
  await tutor!.page.goto(`/sessions/${thread.id}`);
  await tutor!.page.getByLabel("Message", { exact: true }).fill("next time just venmo me $evetutors");
  await tutor!.page.getByRole("button", { name: "Send" }).click();
  await expect.poll(async () => db.report.count({ where: { threadId: thread.id, reason: { contains: "Payment details shared in chat" } } })).toBe(1);
  const message = await db.message.findFirstOrThrow({ where: { threadId: thread.id }, orderBy: { createdAt: "desc" } });
  expect(message.body).toContain("[removed]");
  expect(message.body).not.toContain("$evetutors");
  const safety = await as(browser, baseURL, "safety@tierup.test");
  await safety.goto("/safety?tab=reports");
  await expect(safety.getByText(/Payment details shared in chat/).first()).toBeVisible();
});

test("6. cancelling a direct booking 24 h or more ahead refunds the $1 fee", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  expect(tutor).not.toBeNull();
  const { page: learner } = await newLearner(browser, baseURL);
  await book(learner, tutor!.id, { paid: "direct" });
  await learner.locator("label", { hasText: "My parent and I understand this payment is between our families." }).click();
  await learner.getByRole("button", { name: "Pay $1.00 booking fee & book" }).click();
  await learner.waitForURL(/\/checkout\//);
  await learner.getByRole("button", { name: /\(test mode\)$/ }).click();
  await learner.waitForURL(/\/booked\//);
  const id = sessionId(learner);
  const s = await startIn(id, 3 * 24 * 60);
  expect(s.bookingFeeStatus).toBe("paid");
  await learner.goto(`/sessions/${s.threadId}`);
  await learner.getByRole("button", { name: "Cancel session" }).click();
  const dialog = learner.getByRole("dialog");
  await expect(dialog.getByText("Your $1 booking fee is refunded.")).toBeVisible();
  await dialog.getByRole("button", { name: /Cancel session/ }).click();
  await expect.poll(async () => (await db.tutoringSession.findUniqueOrThrow({ where: { id } })).bookingFeeStatus).toBe("refunded");
});
