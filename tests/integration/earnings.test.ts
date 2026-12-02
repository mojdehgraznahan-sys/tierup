import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/email/send", () => ({ sendEmail: async () => {}, sendEmailSafely: async () => {} }));

import type { PaymentStatus } from "@prisma/client";
import { setPayments } from "@/server/integrations/payments";
import { FakePaymentsProvider } from "@/server/integrations/payments/fake";
import { earningsCsv, earningsView, runPayouts } from "@/server/services/earnings";
import { db, makeSubjects, resetDb, profileCreate } from "./helpers";

let pay: FakePaymentsProvider;
const THU = new Date("2026-12-03T15:00:00Z");
const FRI = new Date("2026-12-04T15:00:00Z"); // Friday 10 am New York
const NEXT_FRI = new Date("2026-12-11T15:00:00Z");

beforeEach(async () => {
  pay = new FakePaymentsProvider();
  setPayments(pay);
  await resetDb();
});
afterEach(() => setPayments(null));
afterAll(() => db.$disconnect());

async function world(opts: { schedule?: "weekly" | "biweekly" | "monthly"; provider?: "stripe_bank" | "debit_instant"; payoutsEnabled?: boolean } = {}) {
  const [algebra] = await makeSubjects("Algebra II");
  const tutor = await db.user.create({
    data: {
      email: "tia@gmail.test", name: "Tia Tutor", roles: ["tutor"], onboardedAt: THU, timeZone: "America/New_York",
      paths: { create: { role: "tutor", path: "independent" } },
      tutorProfiles: { create: profileCreate("independent") },
      independentTutor: {
        create: {
          volunteerOn: false, paidOn: true, payStripeOn: true, payDirectOn: false, baseRateCents: 2500, payoutAccountRef: "acct_tia", payoutsEnabled: opts.payoutsEnabled ?? true, payoutLast4: "4821",
          payoutProvider: opts.provider ?? "stripe_bank", payoutSchedule: opts.schedule ?? "weekly", idVerificationStatus: "verified",
        },
      },
    },
  });
  const learner = await db.user.create({ data: { email: "lee@gmail.test", name: "Lee Learner", roles: ["learner"], onboardedAt: THU } });
  let k = 0;
  /** A paid 60-min $25 session (tutor share $22.50) in a given payment state. */
  const session = async (startsAt: Date, paymentStatus: PaymentStatus, status: "confirmed" | "completed" | "cancelled" = "completed") => {
    const thread = await db.thread.create({ data: { learnerId: learner.id, tutorId: tutor.id, subjectId: algebra!.id, path: "independent" } });
    const charge = await pay.createCharge({ sessionId: `s${++k}`, amountCents: 2650, receiptEmail: learner.email });
    pay.pay(charge.id);
    return db.tutoringSession.create({
      data: {
        threadId: thread.id, learnerId: learner.id, tutorId: tutor.id, subjectId: algebra!.id, path: "independent", format: "online",
        startsAt, durationMin: 60, status, paymentStatus, paymentRef: charge.id,
        rateCentsAtBooking: 2500, priceCents: 2500, serviceFeeCents: 150, platformFeeCents: 250,
      },
    });
  };
  return { tutor, learner, session };
}

describe("payout job", () => {
  it("pays released sessions on Friday, one transfer per session, once", async () => {
    const w = await world();
    const a = await w.session(new Date("2026-12-01T23:00:00Z"), "captured");
    const b = await w.session(new Date("2026-12-02T23:00:00Z"), "captured", "cancelled"); // late learner cancel: still paid
    await w.session(new Date("2026-12-02T20:00:00Z"), "held"); // waiting for the learner
    await w.session(new Date("2026-12-02T21:00:00Z"), "disputed"); // under review

    expect(await runPayouts(THU)).toEqual({ paid: 0, failed: 0 });
    expect(await runPayouts(FRI)).toEqual({ paid: 1, failed: 0 });
    const payout = await db.payout.findFirstOrThrow({ include: { sessions: true } });
    expect(payout).toMatchObject({ status: "paid", amountCents: 4500, feeCents: 0, periodEnd: new Date("2026-12-04T00:00:00Z") });
    expect(payout.sessions.map((s) => s.id).sort()).toEqual([a.id, b.id].sort());
    expect(pay.transfers.map((t) => [t.amountCents, t.destination, t.group])).toEqual([
      [2250, "acct_tia", payout.id],
      [2250, "acct_tia", payout.id],
    ]);

    // Running again the same day changes nothing.
    await runPayouts(new Date(FRI.getTime() + 3600000));
    expect(pay.transfers).toHaveLength(2);
    expect(await db.payout.count()).toBe(1);

    // Released after today's payout: waits for next Friday.
    const late = await w.session(new Date("2026-12-03T23:00:00Z"), "captured");
    await runPayouts(new Date(FRI.getTime() + 7200000));
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: late.id } })).payoutId).toBeNull();
    await runPayouts(NEXT_FRI);
    expect(await db.payout.count()).toBe(2);
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: late.id } })).transferRef).toBeTruthy();
  });

  it("marks a failed payout and retries it on the next run", async () => {
    const w = await world();
    await w.session(new Date("2026-12-01T23:00:00Z"), "captured");
    pay.failTransfers = true;
    expect(await runPayouts(FRI)).toEqual({ paid: 0, failed: 1 });
    expect(await db.payout.findFirstOrThrow()).toMatchObject({ status: "failed", failure: "Insufficient funds in the platform balance" });
    pay.failTransfers = false;
    expect(await runPayouts(new Date(FRI.getTime() + 600000))).toEqual({ paid: 1, failed: 0 });
    expect(await db.payout.findFirstOrThrow()).toMatchObject({ status: "paid", failure: null, amountCents: 2250 });
  });

  it("deducts 1.5% for instant (debit card) payouts and asks Stripe to pay out instantly", async () => {
    const w = await world({ provider: "debit_instant" });
    await w.session(new Date("2026-12-01T23:00:00Z"), "captured");
    await w.session(new Date("2026-12-02T23:00:00Z"), "captured");
    await runPayouts(FRI);
    // 1.5% of $22.50 = 34¢ per session.
    expect(pay.transfers.map((t) => t.amountCents)).toEqual([2216, 2216]);
    expect(await db.payout.findFirstOrThrow()).toMatchObject({ amountCents: 4432, feeCents: 68 });
    expect(pay.instantPayouts).toEqual([{ accountId: "acct_tia", amountCents: 4432, key: expect.any(String) }]);
  });

  it("follows the tutor's schedule and skips accounts that can't receive payouts", async () => {
    const w = await world({ schedule: "biweekly" });
    await w.session(new Date("2026-12-01T23:00:00Z"), "captured");
    expect(await runPayouts(FRI)).toEqual({ paid: 0, failed: 0 }); // Dec 4 is an odd ISO week
    expect(await runPayouts(NEXT_FRI)).toEqual({ paid: 1, failed: 0 });

    await db.independentTutorProfile.update({ where: { tutorId: w.tutor.id }, data: { payoutsEnabled: false, payoutSchedule: "weekly" } });
    await w.session(new Date("2026-12-12T23:00:00Z"), "captured");
    expect(await runPayouts(new Date("2026-12-18T15:00:00Z"))).toEqual({ paid: 0, failed: 0 });
  });
});

describe("dashboard (2j) and export", () => {
  it("shows this month's earnings, money waiting, the next payout and today's sessions", async () => {
    const w = await world();
    await w.session(new Date("2026-12-01T23:00:00Z"), "captured");
    await w.session(new Date("2026-12-02T23:00:00Z"), "held");
    await w.session(new Date("2026-11-20T23:00:00Z"), "captured"); // last month, not yet paid out
    await w.session(new Date("2026-12-03T22:00:00Z"), "held", "confirmed"); // today, 5 pm New York

    const v = await earningsView(w.tutor.id, THU);
    expect(v.monthLabel).toBe("December");
    expect(v.earnedCents).toBe(2250);
    expect(v.sessionCount).toBe(1);
    expect(v.waitingCents).toBe(2250);
    expect(v.nextPayout).toEqual({ label: "Fri, Dec 4", amountCents: 4500, destination: "Bank ••4821" });
    expect(v.today.map((t) => [t.time, t.learner, t.subject, t.priceCents])).toEqual([["5:00 PM", "Lee L.", "Algebra II", 2500]]);
  });

  it("exports earnings as CSV for a date range", async () => {
    const w = await world();
    await w.session(new Date("2026-12-01T23:00:00Z"), "captured");
    await w.session(new Date("2026-12-02T23:00:00Z"), "refunded", "cancelled");
    await runPayouts(FRI);
    const csv = await earningsCsv(w.tutor.id, new Date("2026-12-01T00:00:00Z"), new Date("2027-01-01T00:00:00Z"));
    expect(csv.trim().split("\n")).toEqual([
      "Date,Learner,Subject,Minutes,Session price,TierUp fee,You receive,Status,Paid out",
      "2026-12-01,Lee L.,Algebra II,60,25.00,2.50,22.50,Released,2026-12-04",
      "2026-12-02,Lee L.,Algebra II,60,25.00,2.50,0.00,Refunded,",
    ]);
  });
});
