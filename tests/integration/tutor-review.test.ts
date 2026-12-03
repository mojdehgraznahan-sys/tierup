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
import { reviewAgainAfterEdit } from "@/server/services/tutor-review";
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
