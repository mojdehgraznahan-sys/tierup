import { expect, test, type Browser } from "@playwright/test";
import { db, expectNoAxeViolations, signIn, USERS } from "./helpers";

// The "Confirm it happened & review" popup (handoff v3, R2; SPEC_REVIEWS §1, wireframes 3a and 3b).

async function as(browser: Browser, baseURL: string | undefined, email: string, width = 1280) {
  const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Your privacy choices" }), async (d) => {
    await d.getByRole("button", { name: "Save my choices" }).click();
  });
  await signIn(page, baseURL, email);
  return page;
}

/** A school session between Alex and Maya that ended an hour ago and isn't confirmed yet. */
async function endedSession() {
  const [alex, maya, subject] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { email: USERS.alex } }),
    db.user.findUniqueOrThrow({ where: { email: USERS.maya } }),
    db.subject.findFirstOrThrow({ where: { name: "Algebra II" } }),
  ]);
  const thread = await db.thread.create({ data: { learnerId: alex.id, tutorId: maya.id, subjectId: subject.id, path: "school" } });
  const s = await db.tutoringSession.create({
    data: {
      threadId: thread.id, learnerId: alex.id, tutorId: maya.id, subjectId: subject.id, path: "school", format: "in_person",
      locationKind: "school_space", location: "Library", startsAt: new Date(Date.now() - 105 * 60000), durationMin: 45,
    },
  });
  return { threadId: thread.id, sessionId: s.id };
}

test("desktop: the button follows what's filled in; stars work from the keyboard; the comment posts with details removed", async ({ browser, baseURL }) => {
  const { threadId, sessionId } = await endedSession();
  const page = await as(browser, baseURL, USERS.alex);
  await page.goto(`/sessions/${threadId}`);
  await page.getByRole("complementary", { name: "Session details" }).getByRole("button", { name: "Confirm it happened & review" }).click();
  const dialog = page.getByRole("dialog");

  await expect(dialog.getByRole("button", { name: "Confirm without a review" })).toBeVisible();
  await expect(dialog.getByText(/as “10th grader · Algebra II · \w{3}”, never your name/)).toBeVisible();
  await expectNoAxeViolations(page);

  // Stars: a radiogroup; arrows move and choose, clicking the chosen star again clears it.
  const three = dialog.getByRole("radio", { name: "3 stars: Good" });
  await three.click();
  await expect(three).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByRole("button", { name: "Confirm & post review" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "4 stars: Great" })).toBeFocused();
  await expect(dialog.getByRole("radio", { name: "4 stars: Great" })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("radio", { name: "4 stars: Great" }).click();
  await expect(dialog.getByRole("radiogroup", { name: /^Rate/ }).getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Confirm without a review" })).toBeVisible();
  await dialog.getByRole("radio", { name: "5 stars: Excellent" }).click();
  await dialog.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(dialog.getByRole("radiogroup", { name: /^Rate/ }).getByRole("radio", { checked: true })).toHaveCount(0);

  // Tags are toggle buttons; the comment has a live counter.
  const patient = dialog.getByRole("button", { name: "Patient" });
  await patient.click();
  await expect(patient).toHaveAttribute("aria-pressed", "true");
  await dialog.getByLabel("Comment (optional)").fill("Great! Text me 571-555-0199");
  await expect(dialog.getByText("27/500")).toBeVisible();

  // No-show hides the review fields.
  await dialog.locator("label.seg-opt", { hasText: "No-show" }).click();
  await expect(dialog.getByRole("radiogroup", { name: /Rate/ })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Submit report" })).toBeVisible();
  await dialog.locator("label.seg-opt", { hasText: "It happened" }).click();

  await dialog.getByRole("radio", { name: "4 stars: Great" }).click();
  await dialog.getByRole("button", { name: "Confirm & post review" }).click();
  await expect(page.getByText(/Your review is on Maya R\.'s profile\. We removed contact details from your comment\./)).toBeVisible();
  await expect(dialog).toBeHidden();

  const review = await db.review.findUniqueOrThrow({ where: { sessionId } });
  expect(review).toMatchObject({ stars: 4, tags: ["Patient"], comment: "Great! Text me [removed]" });
  const panel = page.getByRole("complementary", { name: "Session details" });
  await expect(panel.getByRole("img", { name: "4 out of 5 stars" })).toBeVisible();
  await expect(panel.getByText("“Great! Text me [removed]”")).toBeVisible();

  // Edit within 7 days: the same form, starting from what was posted.
  await panel.getByRole("button", { name: "Edit review" }).click();
  const edit = page.getByRole("dialog", { name: "Edit your review" });
  await expect(edit.getByRole("radio", { name: "4 stars: Great" })).toHaveAttribute("aria-checked", "true");
  await edit.getByRole("radio", { name: "5 stars: Excellent" }).click();
  await edit.getByRole("button", { name: "Save review" }).click();
  await expect(edit).toBeHidden();
  await expect.poll(async () => (await db.review.findUniqueOrThrow({ where: { sessionId } })).stars).toBe(5);
  expect((await db.review.findUniqueOrThrow({ where: { sessionId } })).commentOriginal).toBe("Great! Text me 571-555-0199");
});

test("phone (375px): a bottom sheet with large stars, Post review and Skip, just confirm", async ({ browser, baseURL }) => {
  const { threadId, sessionId } = await endedSession();
  const page = await as(browser, baseURL, USERS.alex, 375);
  await page.goto(`/sessions/${threadId}?wrapup=1`);
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const box = (await sheet.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(370);
  expect(box.y + box.height).toBeGreaterThan(895); // anchored to the bottom
  const star = (await sheet.getByRole("radio", { name: "5 stars: Excellent" }).boundingBox())!;
  expect(star.width).toBeGreaterThanOrEqual(48);
  await expectNoAxeViolations(page);
  await expect(sheet.getByRole("button", { name: "Post review" })).toBeDisabled();
  await expect(sheet.getByRole("button", { name: "Confirm without a review" })).toBeHidden();
  await sheet.getByRole("button", { name: "Skip, just confirm" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).confirmation).toBe("happened");
  expect(await db.review.count({ where: { sessionId } })).toBe(0);
});
