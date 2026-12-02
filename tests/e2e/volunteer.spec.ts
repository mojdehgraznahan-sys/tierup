import { expect, test, type Browser, type Page } from "@playwright/test";
import { db, signIn, startIn } from "./helpers";
import { onboard } from "./onboard";

// Paid or volunteer on the independent path, end to end (FEATURE_SPEC §1, PROMPTS.md prompt 5):
// 1. a tutor onboards as a volunteer, is verified and listed, a learner books with no payment, confirms, and the
//    hours are in the log PDF (with a verify code that checks out);
// 2. a tutor onboards for pay; once Stripe is ready they're listed, booked and paid;
// 3. that tutor switches to volunteer: the paid booking keeps its price, a new one is free, and confirming the
//    paid one releases its money;
// 4. switching to paid without Stripe keeps a tutor listed as a volunteer;
// 5. a no-show on a volunteer session adds no hours and goes to Trust & Safety.
// The payments fake lives inside the server, so Stripe onboarding is marked done in the database (as the
// account.updated webhook would). The payout transfer itself is covered by tests/integration/earnings.test.ts.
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

/** A fresh adult learner on the independent path, free every evening (so they never collide with other specs). */
async function newLearner(browser: Browser, baseURL: string | undefined) {
  const email = `vol.learner.${Date.now()}.${Math.floor(Math.random() * 1e6)}@gmail.test`;
  await db.user.create({
    data: {
      email, name: "Lee Learner", emailVerified: new Date(), roles: ["learner"], onboardedAt: new Date(), formats: ["online"],
      birthDate: new Date("2000-01-01T00:00:00Z"), timeZone: "America/New_York", city: "Fairfax", region: "VA",
      paths: { create: { role: "learner", path: "independent" } },
      windows: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 15 * 60, endMinute: 23 * 60 })) },
    },
  });
  return as(browser, baseURL, email, true);
}

/** Onboards a new independent tutor through the wizard; their parent approves and T&S verifies their ID. */
async function newTutor(browser: Browser, baseURL: string | undefined, mode: "paid" | "volunteer") {
  const email = `vol.tutor.${mode}.${Date.now()}@gmail.test`;
  const page = await as(browser, baseURL, email, true);
  await onboard(page, { role: "tutor", path: "independent", mode });
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  await db.parentConsent.update({ where: { studentId: user.id }, data: { status: "approved", decidedAt: new Date() } });
  await db.independentTutorProfile.update({ where: { tutorId: user.id }, data: { idVerificationStatus: "verified" } });
  return { page, user };
}

async function bookFirstTime(learner: Page, tutorId: string, volunteer: boolean) {
  await learner.goto(`/tutors/${tutorId}/book?path=independent`);
  await learner.locator("label.seg-opt", { hasText: "Online" }).click();
  await learner.locator("button.chip").first().click();
  if (volunteer) {
    await expect(learner.getByText(/volunteers their time, so there's nothing to pay/)).toBeVisible();
    await learner.getByRole("button", { name: "Confirm booking" }).click();
    await learner.waitForURL(/\/booked\//);
  } else {
    await learner.waitForURL(/\/checkout\//);
  }
  return new URL(learner.url()).pathname.split("/").pop()!;
}

async function confirmSession(page: Page, threadId: string, happened: "It happened" | "No-show") {
  await page.goto(`/sessions/${threadId}`);
  await page.getByRole("complementary", { name: "Session details" }).getByRole("button", { name: "Confirm it happened & review" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("label.seg-opt", { hasText: happened }).click();
  if (happened === "It happened") await dialog.locator("label", { hasText: "5 stars" }).click();
  await dialog.getByRole("button", { name: "Submit" }).click();
  await expect(dialog).toBeHidden();
}

let volunteerTutorId = "";
let paidTutor: { page: Page; id: string } | null = null;
let paidSessionId = "";

test("1. a volunteer is listed, booked for free, confirmed, and the hours are in the log PDF", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const { page: tutor, user } = await newTutor(browser, baseURL, "volunteer");
  volunteerTutorId = user.id;
  expect(await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: user.id } })).toMatchObject({ mode: "volunteer", baseRateCents: null, payoutAccountRef: null });

  // Listed without any Stripe setup: the free-only filter shows them.
  const learner = await newLearner(browser, baseURL);
  await learner.goto("/path?to=independent&next=/find?free=1");
  const card = learner.locator("article", { hasText: "Eve E." }).first();
  await expect(card.getByText("Free", { exact: true })).toBeVisible();
  await expect(card.getByText("Volunteer", { exact: true })).toBeVisible();

  const sessionId = await bookFirstTime(learner, user.id, true);
  await expect(learner.getByText("Free · volunteer tutor")).toBeVisible();
  const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } });
  expect(s).toMatchObject({ pricingMode: "volunteer", paymentStatus: "none", priceCents: null, paymentRef: null });
  expect(s.meetUrl).toMatch(/^https:\/\/meet\.google\.com\//);

  await startIn(sessionId, -2 * s.durationMin);
  await confirmSession(learner, s.threadId, "It happened");
  expect(await db.volunteerHourEntry.findUniqueOrThrow({ where: { sessionId } })).toMatchObject({ minutes: s.durationMin, source: "learner_confirmed" });

  // The dashboard's hours card, and the PDF with its verify code.
  await tutor.goto("/path?to=independent&next=/dashboard");
  await expect(tutor.getByText(/Volunteer hours · \d{4}–\d{2}/)).toBeVisible();
  const pdf = await tutor.request.get("/api/volunteer-log");
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  const exp = await db.volunteerLogExport.findFirstOrThrow({ where: { tutorId: user.id }, orderBy: { createdAt: "desc" } });
  expect(exp.sessionCount).toBe(1);
  const check = await as(browser, baseURL, null);
  await check.goto(`/verify/${exp.verifyCode}`);
  await expect(check.getByRole("heading", { name: "This log is genuine" })).toBeVisible();
  await expect(check.getByText(/Lee/)).toHaveCount(0);
});

test("2. a paid tutor is listed once Stripe is ready, then booked and paid", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const { page, user } = await newTutor(browser, baseURL, "paid");
  paidTutor = { page, id: user.id };
  expect(await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: user.id } })).toMatchObject({ mode: "paid", baseRateCents: 2000 });
  // Not listed (so not bookable) until Stripe payouts work.
  const learner = await newLearner(browser, baseURL);
  const before = await learner.goto(`/tutors/${user.id}/book?path=independent`);
  expect(before?.status()).toBe(404);

  // Stripe onboarding finished (what account.updated records).
  await db.independentTutorProfile.update({ where: { tutorId: user.id }, data: { payoutAccountRef: `acct_e2e_${Date.now()}`, payoutsEnabled: true, payoutLast4: "4821" } });
  paidSessionId = await bookFirstTime(learner, user.id, false);
  await learner.getByRole("button", { name: /\(test mode\)$/ }).click();
  await learner.waitForURL(/\/booked\//);
  await expect(learner.getByText(/✓ Paid · \$/)).toBeVisible();
  expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: paidSessionId } })).toMatchObject({ pricingMode: "paid", paymentStatus: "held", priceCents: 2000 });
});

test("3. switching paid → volunteer: the paid booking keeps its price, a new booking is free", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  expect(paidTutor).not.toBeNull();
  const tutor = paidTutor!.page;
  await tutor.goto("/path?to=independent&next=/dashboard");
  await tutor.locator("label.seg-opt", { hasText: "Volunteer" }).click();
  await expect.poll(async () => (await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: paidTutor!.id } })).mode).toBe("volunteer");
  expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: paidSessionId } })).toMatchObject({ pricingMode: "paid", priceCents: 2000, paymentStatus: "held" });

  const learner = await newLearner(browser, baseURL);
  const second = await bookFirstTime(learner, paidTutor!.id, true);
  expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: second } })).toMatchObject({ pricingMode: "volunteer", priceCents: null });

  // The paid one is confirmed afterwards and its money released as usual.
  const paid = await startIn(paidSessionId, -120);
  const { learner: payer } = await db.tutoringSession.findUniqueOrThrow({ where: { id: paid.id }, include: { learner: true } });
  const payerPage = await as(browser, baseURL, payer.email, true);
  await confirmSession(payerPage, paid.threadId, "It happened");
  expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: paid.id } })).paymentStatus).toBe("captured");
});

test("4. switching to paid without Stripe keeps the tutor listed as a volunteer", async ({ browser, baseURL }) => {
  const sam = await db.user.findFirstOrThrow({ where: { name: "Sam K." } });
  const page = await as(browser, baseURL, sam.email);
  await page.goto("/path?to=independent&next=/dashboard");
  await page.locator("label.seg-opt", { hasText: "Paid" }).click();
  await page.getByLabel("Hourly rate (USD)").fill("25");
  await page.getByRole("button", { name: "Tutor for pay" }).click();
  await page.waitForURL(/\/dashboard\/setup/);
  await expect(page.getByText(/until then you stay listed as a volunteer/)).toBeVisible();
  const p = await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: sam.id } });
  expect(p.mode).toBe("volunteer");
  expect(p.paidRequestedAt).not.toBeNull();
  expect(p.baseRateCents).toBe(2500);

  const learner = await newLearner(browser, baseURL);
  await learner.goto("/path?to=independent&next=/find?free=1");
  await expect(learner.locator("article", { hasText: "Sam K." })).toBeVisible();
});

test("5. a no-show on a volunteer session adds no hours and goes to Trust & Safety", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  expect(volunteerTutorId).not.toBe("");
  const learner = await newLearner(browser, baseURL);
  const sessionId = await bookFirstTime(learner, volunteerTutorId, true);
  const s = await startIn(sessionId, -120);
  await confirmSession(learner, s.threadId, "No-show");
  expect(await db.volunteerHourEntry.count({ where: { sessionId } })).toBe(0);

  const safety = await as(browser, baseURL, "safety@tierup.test");
  await safety.goto("/safety?tab=reviews");
  const card = safety.locator(".card", { hasText: "Lee L. with Eve E." }).filter({ hasText: "Free · volunteer · no hours yet" }).first();
  await card.getByRole("button", { name: "No hours" }).click();
  await expect.poll(async () => (await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).caseDecidedAt).not.toBeNull();
  expect(await db.volunteerHourEntry.count({ where: { sessionId } })).toBe(0);
});
