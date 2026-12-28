// Decided 2026-12-02: no Stripe. TierUp's Trust & Safety team approves each new independent tutor by hand,
// and the independent path runs without any Stripe key (volunteers, and paid tutors paid family to family).
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email/send";

const sent: Email[] = [];
vi.mock("@/server/email/send", () => ({
  sendEmail: async (e: Email) => void sent.push(e),
  sendEmailSafely: async (e: Email) => void sent.push(e),
}));

import { setMeetProvider } from "@/server/integrations/meet";
import { FakeMeetProvider } from "@/server/integrations/meet/fake";
import { setPayments, type PaymentsProvider } from "@/server/integrations/payments";
import { setupView } from "@/server/services/independent-setup";
import * as ts from "@/server/services/trust-safety";
import { notifySafetyOfNewTutor, reviewAgainAfterEdit, tutorApprovalDigest, waitingTutors } from "@/server/services/tutor-review";
import { releaseHold } from "@/server/services/independent-booking";
import { db, makeAccount, makeSubjects, resetDb, signUp } from "./helpers";

const NOW = new Date("2026-12-02T12:00:00Z");

/** Any call into payments fails the test: nothing here may need Stripe. */
const noStripe = new Proxy({}, { get: (_t, prop) => (prop === "then" ? undefined : () => { throw new Error(`Stripe was called: ${String(prop)}`); }) }) as PaymentsProvider;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  process.env.INDEPENDENT_PATH = "on";
  setPayments(noStripe);
  setMeetProvider(new FakeMeetProvider());
  sent.length = 0;
  await resetDb();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.INDEPENDENT_PATH;
  setPayments(null);
  setMeetProvider(null);
});
afterAll(() => db.$disconnect());

async function volunteerSignUp() {
  const safety = await db.user.create({ data: { email: "safety@tierup.test", name: "Sam Safety", roles: ["trust_safety"], onboardedAt: NOW } });
  const [s] = await makeSubjects("Biology");
  const account = await makeAccount("vol@gmail.test");
  const r = await signUp(account.id, {
    role: "tutor", path: "independent", volunteerOn: true, firstName: "Vee", lastName: "Volunteer", grade: null, birthDate: "2000-01-01",
    city: "Fairfax", region: "VA", timeZone: "America/New_York", subjectKeys: [s!.id], blocks: ["evening"], format: "online",
  });
  return { safety: { id: safety.id, roles: safety.roles }, tutorId: account.id, r };
}

describe("approval by TierUp", () => {
  it("a new independent tutor waits for approval, and Trust & Safety hears about it", async () => {
    const { tutorId, r } = await volunteerSignUp();
    expect(r.toast).toBe("Profile saved as a volunteer. Next: approval by TierUp");
    expect((await setupView(tutorId)).steps.find((x) => x.key === "id")).toMatchObject({ label: "Approved by TierUp", done: false });
    const alert = sent.find((e) => e.to === "safety@tierup.test");
    expect(alert?.subject).toBe("New tutor to review: Tia T.");
    expect(alert?.text).toContain("/safety?tab=ids");
  });

  it("approving emails the tutor; not approving asks them to update their profile, and an edit sends them back for review", async () => {
    const { safety, tutorId } = await volunteerSignUp();
    sent.length = 0;

    await ts.decideIdCheck(safety, tutorId, "reject");
    expect(sent.at(-1)).toMatchObject({ to: "vol@gmail.test", subject: "Your TierUp tutor profile isn't approved yet" });
    expect((await ts.idChecks(safety, NOW))[0]).toMatchObject({ idStatus: "failed", listed: false });

    sent.length = 0;
    expect(await reviewAgainAfterEdit(tutorId)).toBe(true);
    expect((await ts.idChecks(safety, NOW))[0]).toMatchObject({ idStatus: "pending" });
    expect(sent.map((e) => e.subject)).toEqual(["New tutor to review: Tia T."]);
    // Only a tutor who wasn't approved goes back in the queue.
    expect(await reviewAgainAfterEdit(tutorId)).toBe(false);

    await ts.decideIdCheck(safety, tutorId, "verify");
    expect(sent.at(-1)).toMatchObject({ to: "vol@gmail.test", subject: "You're approved to tutor on TierUp" });
    expect((await ts.idChecks(safety, NOW))[0]).toMatchObject({ idStatus: "verified", listed: true });
  });
});

describe("telling admins and Trust & Safety about tutors waiting for approval", () => {
  beforeEach(() => {
    process.env.ADMIN_EMAILS = "Owner@TierUp.test, safety@tierup.test";
  });
  afterEach(() => {
    delete process.env.ADMIN_EMAILS;
  });

  it("emails the team and every admin once each, with a link each of them can open", async () => {
    await volunteerSignUp();
    const alerts = sent.filter((e) => e.subject === "New tutor to review: Tia T.");
    // safety@ is on the team and an admin: one email, to the team's page.
    expect(alerts.map((e) => e.to).sort()).toEqual(["owner@tierup.test", "safety@tierup.test"]);
    expect(alerts.find((e) => e.to === "safety@tierup.test")!.text).toContain("/safety?tab=ids");
    expect(alerts.find((e) => e.to === "owner@tierup.test")!.text).toContain("/admin?tab=safety");
    expect(alerts[0]!.text).not.toContain("Nobody is on the Trust & Safety team");
  });

  it("still tells the admins when nobody is on the team, and says so", async () => {
    const { safety, tutorId } = await volunteerSignUp();
    await db.user.update({ where: { id: safety.id }, data: { roles: [] } });
    sent.length = 0;
    await notifySafetyOfNewTutor(tutorId);
    expect(sent.map((e) => e.to).sort()).toEqual(["owner@tierup.test", "safety@tierup.test"]);
    expect(sent[0]!.text).toContain("Nobody is on the Trust & Safety team yet");
  });

  it("lists who's waiting and for how long, and sends a daily reminder at most once a day", async () => {
    const { safety, tutorId } = await volunteerSignUp();
    // The database stamps rows with the real clock; pin it to the test's "now".
    await db.independentTutorProfile.update({ where: { tutorId }, data: { createdAt: NOW } });
    const later = new Date(NOW.getTime() + 2 * 86400000 + 3600000);
    expect(await waitingTutors(later)).toMatchObject([{ id: tutorId, name: "Tia T.", waiting: "2 days", needsConsent: false }]);

    sent.length = 0;
    expect(await tutorApprovalDigest(later)).toEqual({ sent: 2, waiting: 1 });
    expect(sent.map((e) => e.subject)).toEqual(["1 tutor is waiting for TierUp approval", "1 tutor is waiting for TierUp approval"]);
    expect(sent[0]!.text).toContain("Tia T. (Austin, TX): waiting 2 days.");
    // A second run the same day sends nothing; the next day it reminds again.
    expect(await tutorApprovalDigest(new Date(later.getTime() + 3600000))).toEqual({ sent: 0, waiting: 1 });
    expect((await tutorApprovalDigest(new Date(later.getTime() + 86400000))).sent).toBe(2);

    // Approved: nobody waiting, no reminder.
    await ts.decideIdCheck(safety, tutorId, "verify");
    sent.length = 0;
    expect(await waitingTutors(later)).toEqual([]);
    expect(await tutorApprovalDigest(new Date(later.getTime() + 3 * 86400000))).toEqual({ sent: 0, waiting: 0 });
    expect(sent).toEqual([]);
  });

  it("a tutor who wasn't approved isn't 'waiting for TierUp' until they update their profile", async () => {
    const { safety, tutorId } = await volunteerSignUp();
    await ts.decideIdCheck(safety, tutorId, "reject");
    expect(await waitingTutors(NOW)).toEqual([]);
    await reviewAgainAfterEdit(tutorId);
    expect((await waitingTutors(NOW)).map((t) => t.id)).toEqual([tutorId]);
  });
});

describe("no Stripe", () => {
  it("releasing a booking with no charge (a parent who never approved) doesn't touch Stripe", async () => {
    const { tutorId } = await volunteerSignUp();
    const [s] = await makeSubjects("Chemistry");
    const learner = await db.user.create({ data: { email: "lee@gmail.test", name: "Lee Learner", roles: ["learner"], onboardedAt: NOW } });
    const thread = await db.thread.create({ data: { learnerId: learner.id, tutorId, subjectId: s!.id, path: "independent" } });
    const hold = await db.tutoringSession.create({
      data: {
        threadId: thread.id, learnerId: learner.id, tutorId, subjectId: s!.id, path: "independent", format: "online", payMethod: "direct",
        startsAt: new Date(NOW.getTime() + 86400000), status: "requested",
      },
    });
    await releaseHold(hold.id, null, "Parent didn't approve in time");
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: hold.id } })).status).toBe("cancelled");
  });

  it("a Trust & Safety pause with no paid sessions doesn't touch Stripe", async () => {
    const { safety, tutorId } = await volunteerSignUp();
    const r = await db.report.create({ data: { reporterId: safety.id, againstUserId: tutorId, path: "independent", reason: "Test" } });
    await ts.pauseFromSafety(safety, r.id, NOW);
    expect((await db.tutorStatus.findUniqueOrThrow({ where: { tutorId } })).pausedIndependent).toBe(true);
  });
});
