import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email/send";

const sent: Email[] = [];
vi.mock("@/server/email/send", () => ({
  sendEmail: async (e: Email) => void sent.push(e),
  sendEmailSafely: async (e: Email) => void sent.push(e),
}));

import type { PaymentStatus } from "@prisma/client";
import { setMeetProvider } from "@/server/integrations/meet";
import { FakeMeetProvider } from "@/server/integrations/meet/fake";
import { setPayments } from "@/server/integrations/payments";
import { FakePaymentsProvider } from "@/server/integrations/payments/fake";
import { independentListedWhere } from "@/server/policies/discoverability";
import { runPayouts } from "@/server/services/earnings";
import { confirmNudges } from "@/server/services/independent-sessions";
import { syncIdCheck } from "@/server/services/independent-setup";
import { threadRole } from "@/server/services/messaging";
import * as ts from "@/server/services/trust-safety";
import { db, makeSchool, makeSubjects, resetDb, profileCreate } from "./helpers";

let pay: FakePaymentsProvider;
const NOW = new Date("2026-12-01T12:00:00Z");
const HOUR = 3600000;
const ADMIN = { email: "admin@tierup.test" };

beforeEach(async () => {
  sent.length = 0;
  process.env.ADMIN_EMAILS = ADMIN.email;
  pay = new FakePaymentsProvider();
  setPayments(pay);
  setMeetProvider(new FakeMeetProvider());
  await resetDb();
});
afterEach(() => {
  delete process.env.ADMIN_EMAILS;
  setPayments(null);
  setMeetProvider(null);
});
afterAll(() => db.$disconnect());

async function world() {
  const [algebra] = await makeSubjects("Algebra II");
  await ts.addSafetyMember(ADMIN, "safety@tierup.test");
  const safety = await db.user.findUniqueOrThrow({ where: { email: "safety@tierup.test" } });
  const tutor = await db.user.create({
    data: {
      email: "tia@gmail.test", name: "Tia Tutor", roles: ["tutor"], onboardedAt: NOW, timeZone: "America/New_York", birthDate: new Date("2000-01-01"),
      paths: { create: { role: "tutor", path: "independent" } },
      tutorStatus: { create: {} },
      tutorProfiles: { create: profileCreate("independent") },
      independentTutor: { create: { volunteerOn: false, paidOn: true, payStripeOn: true, payDirectOn: false, baseRateCents: 2500, payoutAccountRef: "acct_tia", payoutsEnabled: true, idVerificationStatus: "verified", payoutLast4: "4821" } },
      independentSubjects: { create: { subjectId: algebra!.id } },
    },
  });
  const learner = await db.user.create({ data: { email: "lee@gmail.test", name: "Lee Learner", roles: ["learner"], onboardedAt: NOW, birthDate: new Date("2000-01-01") } });
  const session = async (startsAt: Date, paymentStatus: PaymentStatus, status: "confirmed" | "completed" = "completed") => {
    const thread = await db.thread.create({ data: { learnerId: learner.id, tutorId: tutor.id, subjectId: algebra!.id, path: "independent" } });
    const charge = await pay.createCharge({ sessionId: thread.id, amountCents: 2650, receiptEmail: learner.email });
    pay.pay(charge.id);
    return db.tutoringSession.create({
      data: {
        threadId: thread.id, learnerId: learner.id, tutorId: tutor.id, subjectId: algebra!.id, path: "independent", format: "online",
        startsAt, durationMin: 60, status, paymentStatus, paymentRef: charge.id, confirmation: paymentStatus === "disputed" ? "problem" : null,
        rateCentsAtBooking: 2500, priceCents: 2500, serviceFeeCents: 150, platformFeeCents: 250, meetUrl: "https://meet.google.com/abc-defg-hij", calendarEventId: `evt-${thread.id}`,
      },
      include: { thread: true },
    });
  };
  return { safety, tutor, learner, session, algebra: algebra! };
}

describe("the team (admins only)", () => {
  it("adds and removes members; never a student or school staff account", async () => {
    const w = await world();
    expect(w.safety.roles).toEqual(["trust_safety"]);
    await expect(ts.addSafetyMember({ email: "someone@else.test" }, "x@y.test")).rejects.toThrow("Admins only");
    await expect(ts.addSafetyMember(ADMIN, w.learner.email)).rejects.toThrow("student or school staff");
    await db.session.create({ data: { sessionToken: "tok", userId: w.safety.id, expires: new Date(Date.now() + HOUR) } });
    await ts.removeSafetyMember(ADMIN, w.safety.id);
    expect((await db.user.findUniqueOrThrow({ where: { id: w.safety.id } })).roles).toEqual([]);
    expect(await db.session.count({ where: { userId: w.safety.id } })).toBe(0);
  });

  it("reads independent chats only, never school ones", async () => {
    const w = await world();
    const s = await w.session(new Date(NOW.getTime() - 2 * HOUR), "held");
    const indy = await db.thread.findUniqueOrThrow({ where: { id: s.threadId }, include: { learner: true, tutor: true } });
    expect(threadRole(w.safety, indy)).toBe("staff");
    const school = await makeSchool();
    const schoolThread = await db.thread.create({ data: { learnerId: w.learner.id, tutorId: w.tutor.id, subjectId: w.algebra.id }, include: { learner: true, tutor: true } });
    await db.user.updateMany({ where: { id: { in: [w.learner.id, w.tutor.id] } }, data: { schoolId: school.id } });
    expect(threadRole(w.safety, schoolThread)).toBeNull();
    await expect(ts.reviewQueue(w.learner)).rejects.toThrow("Trust & Safety only");
  });
});

describe("refund reviews", () => {
  it("refunds in full", async () => {
    const w = await world();
    const s = await w.session(new Date(NOW.getTime() - 2 * HOUR), "disputed");
    await db.report.create({ data: { reporterId: w.learner.id, againstUserId: w.tutor.id, sessionId: s.id, path: "independent", reason: "Problem", automatic: true } });
    expect((await ts.reviewQueue(w.safety)).map((r) => [r.id, r.learnerSaid, r.tutorCents])).toEqual([[s.id, "Problem", 2250]]);

    await ts.decideReview(w.safety, s.id, { decision: "refund_full" });
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ paymentStatus: "refunded" });
    expect(pay.charges.get(s.paymentRef!)!.refundedCents).toBe(2650);
    expect((await db.report.findFirstOrThrow()).status).toBe("dismissed");
    expect(sent.map((e) => e.to).sort()).toEqual([w.learner.email, w.tutor.email].sort());
    await expect(ts.decideReview(w.safety, s.id, { decision: "release" })).rejects.toThrow("already decided");
  });

  it("refunds part, and the tutor's payout shrinks in proportion", async () => {
    const w = await world();
    const s = await w.session(new Date(NOW.getTime() - 2 * HOUR), "disputed");
    await expect(ts.decideReview(w.safety, s.id, { decision: "refund_partial", amountCents: 2500 })).rejects.toThrow("less than");
    await ts.decideReview(w.safety, s.id, { decision: "refund_partial", amountCents: 1000 });
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ paymentStatus: "captured", refundedCents: 1000 });
    expect(pay.charges.get(s.paymentRef!)!.refundedCents).toBe(1000);
    // $15 kept of $25, minus 10%: $13.50, paid on Friday.
    await runPayouts(new Date("2026-12-04T15:00:00Z"));
    expect(pay.transfers.map((t) => t.amountCents)).toEqual([1350]);
  });

  it("releases to the tutor", async () => {
    const w = await world();
    const s = await w.session(new Date(NOW.getTime() - 2 * HOUR), "disputed");
    await ts.decideReview(w.safety, s.id, { decision: "release" });
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ paymentStatus: "captured", refundedCents: 0 });
    expect(pay.charges.get(s.paymentRef!)!.refundedCents).toBeUndefined();
  });
});

describe("reports", () => {
  it("shows independent reports only, and pausing hides the tutor and refunds their upcoming sessions", async () => {
    const w = await world();
    const upcoming = await w.session(new Date(NOW.getTime() + 48 * HOUR), "held", "confirmed");
    const r = await db.report.create({ data: { reporterId: w.learner.id, againstUserId: w.tutor.id, path: "independent", reason: "Asked to pay off TierUp" } });
    await db.report.create({ data: { reporterId: w.learner.id, againstUserId: w.tutor.id, path: "school", reason: "School matter" } });
    expect((await ts.safetyReports(w.safety)).map((x) => x.reason)).toEqual(["Asked to pay off TierUp"]);

    await ts.pauseFromSafety(w.safety, r.id, NOW);
    expect(await db.user.count({ where: { id: w.tutor.id, ...independentListedWhere(NOW) } })).toBe(0);
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: upcoming.id } })).toMatchObject({ status: "cancelled", paymentStatus: "refunded" });
    expect(pay.charges.get(upcoming.paymentRef!)!.refundedCents).toBe(2650);
    expect(sent.some((e) => e.to === w.tutor.email && e.subject.includes("paused"))).toBe(true);

    await ts.unpauseFromSafety(w.safety, r.id);
    expect(await db.user.count({ where: { id: w.tutor.id, ...independentListedWhere(NOW) } })).toBe(1);
  });

  it("alerts the team about new independent reports, once", async () => {
    const w = await world();
    await db.report.create({ data: { reporterId: w.learner.id, againstUserId: w.tutor.id, path: "independent", reason: "Rude" } });
    await db.report.create({ data: { reporterId: w.learner.id, path: "school", reason: "School matter" } });
    expect(await ts.alertSafetyTeam(NOW)).toEqual({ alerted: 1 });
    expect(sent.map((e) => e.to)).toEqual(["safety@tierup.test"]);
    expect(await ts.alertSafetyTeam(NOW)).toEqual({ alerted: 0 });
  });
});

describe("notifications", () => {
  it("nudges the learner to confirm at the end and a day later, then stops", async () => {
    const w = await world();
    const s = await w.session(new Date(NOW.getTime() - 30 * 60000), "held", "confirmed"); // ends in 30 min
    expect(await confirmNudges(NOW)).toEqual({ sent: 0 });
    const end = s.startsAt.getTime() + 60 * 60000;
    expect(await confirmNudges(new Date(end + 60000))).toEqual({ sent: 1 });
    expect(await confirmNudges(new Date(end + 2 * HOUR))).toEqual({ sent: 0 });
    expect(await confirmNudges(new Date(end + 25 * HOUR))).toEqual({ sent: 1 });
    expect(await confirmNudges(new Date(end + 40 * HOUR))).toEqual({ sent: 0 });
    expect(sent.map((e) => e.subject)).toEqual(["How did Algebra II with Tia T. go?", "Reminder: how did Algebra II go?"]);
  });

  it("tells the tutor (and a parent who holds the account) about payouts; a failure once", async () => {
    const w = await world();
    await db.user.update({ where: { id: w.tutor.id }, data: { consent: { create: { parentEmail: "mom@example.com", token: "tok-tia", status: "approved" } } } });
    await db.independentTutorProfile.update({ where: { tutorId: w.tutor.id }, data: { payoutHolder: "parent" } });
    await w.session(new Date(NOW.getTime() - 2 * HOUR), "captured");
    pay.failTransfers = true;
    await runPayouts(new Date("2026-12-04T15:00:00Z"));
    await runPayouts(new Date("2026-12-04T16:00:00Z"));
    expect(sent.filter((e) => e.subject.includes("didn't go through")).map((e) => e.to)).toEqual([w.tutor.email, "mom@example.com"]);
    pay.failTransfers = false;
    await runPayouts(new Date("2026-12-04T17:00:00Z"));
    const paidMail = sent.filter((e) => e.subject.startsWith("Payout sent"));
    expect(paidMail.map((e) => e.to)).toEqual([w.tutor.email, "mom@example.com"]);
    expect(paidMail[0]!.text).toContain("$22.50");
    expect(paidMail[1]!.text).toContain("Tia T.'s earnings");
  });

  it("tells the tutor when a (legacy Stripe) ID check fails", async () => {
    const w = await world();
    await db.independentTutorProfile.update({ where: { tutorId: w.tutor.id }, data: { idVerificationStatus: "pending", idVerificationRef: "vs_1" } });
    pay.idChecks.set("vs_1", "failed");
    await syncIdCheck(w.tutor.id);
    expect(sent.map((e) => e.subject)).toEqual(["Your TierUp tutor profile isn't approved yet"]);
  });
});

describe("M6: per-path pause, hiding a profile, ID checks, the session log", () => {
  it("a Trust & Safety pause stays on the independent path, releases unpaid holds and tells the learner", async () => {
    const w = await world();
    const school = await makeSchool("Home High", ["home.test"]);
    await db.user.update({ where: { id: w.tutor.id }, data: { schoolId: school.id } });
    const upcoming = await w.session(new Date(NOW.getTime() + 48 * HOUR), "held", "confirmed");
    // A booking still waiting for payment (its charge isn't paid).
    const holdThread = await db.thread.create({ data: { learnerId: w.learner.id, tutorId: w.tutor.id, subjectId: w.algebra.id, path: "independent" } });
    const unpaid = await pay.createCharge({ sessionId: holdThread.id, amountCents: 2650, receiptEmail: w.learner.email });
    const hold = await db.tutoringSession.create({
      data: {
        threadId: holdThread.id, learnerId: w.learner.id, tutorId: w.tutor.id, subjectId: w.algebra.id, path: "independent", format: "online",
        startsAt: new Date(NOW.getTime() + 72 * HOUR), status: "requested", paymentStatus: "pending", paymentRef: unpaid.id,
      },
    });
    const schoolThread = await db.thread.create({ data: { learnerId: w.learner.id, tutorId: w.tutor.id, subjectId: w.algebra.id } });
    const schoolSession = await db.tutoringSession.create({
      data: { threadId: schoolThread.id, learnerId: w.learner.id, tutorId: w.tutor.id, subjectId: w.algebra.id, startsAt: new Date(NOW.getTime() + 24 * HOUR), format: "in_person", status: "confirmed" },
    });
    const r = await db.report.create({ data: { reporterId: w.learner.id, againstUserId: w.tutor.id, path: "independent", reason: "Asked to pay off TierUp" } });

    await ts.pauseFromSafety(w.safety, r.id, NOW);
    expect(await db.tutorStatus.findUniqueOrThrow({ where: { tutorId: w.tutor.id } })).toMatchObject({ paused: false, pausedIndependent: true });
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: upcoming.id } })).status).toBe("cancelled");
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: hold.id } })).status).toBe("cancelled");
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: schoolSession.id } })).status).toBe("confirmed");
    expect(pay.charges.get(unpaid.id)!.status).toBe("canceled");
    expect(sent.some((e) => e.to === w.learner.email && e.subject.startsWith("Cancelled: Algebra II"))).toBe(true);
  });

  it("hides and unhides the tutor's independent profile from a report, and only that one", async () => {
    const w = await world();
    await db.tutorProfile.create({ data: { ...profileCreate("school"), userId: w.tutor.id } });
    const r = await db.report.create({ data: { reporterId: w.learner.id, againstUserId: w.tutor.id, path: "independent", reason: "Odd profile" } });
    await ts.hideProfileFromSafety(w.safety, r.id, NOW);
    expect(await db.user.count({ where: { id: w.tutor.id, ...independentListedWhere(NOW) } })).toBe(0);
    expect((await db.tutorProfile.findFirstOrThrow({ where: { userId: w.tutor.id, path: "school" } })).hiddenAt).toBeNull();
    expect((await ts.safetyReports(w.safety))[0]!.against).toMatchObject({ hasProfile: true, profileHidden: true });
    expect(sent.at(-1)).toMatchObject({ to: w.tutor.email, subject: "Your tutor profile is hidden for now" });
    await ts.unhideProfileFromSafety(w.safety, r.id);
    expect(await db.user.count({ where: { id: w.tutor.id, ...independentListedWhere(NOW) } })).toBe(1);
  });

  it("lists new tutors with area, rate, Google and whether they're listed; Approve and Don't approve work", async () => {
    const w = await world();
    const [row] = await ts.idChecks(w.safety, NOW);
    expect(row).toMatchObject({ name: "Tia T.", area: "Austin, TX", offers: "Paid (Stripe)", rateCents: 2500, stripe: "ready", googleConnected: false, idStatus: "verified", listed: true, missing: [] });

    await ts.decideIdCheck(w.safety, w.tutor.id, "reject");
    expect((await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: w.tutor.id } })).idVerificationStatus).toBe("failed");
    expect(sent.at(-1)).toMatchObject({ to: w.tutor.email, subject: "Your TierUp tutor profile isn't approved yet" });
    expect(sent.at(-1)!.text).toContain("/dashboard/profile");
    expect((await ts.idChecks(w.safety, NOW))[0]).toMatchObject({ idStatus: "failed", listed: false });

    expect(await ts.decideIdCheck(w.safety, w.tutor.id, "verify")).toEqual({ toast: "Tia T. is approved" });
    expect(sent.at(-1)).toMatchObject({ to: w.tutor.email, subject: "You're approved to tutor on TierUp" });
    await db.independentTutorProfile.update({ where: { tutorId: w.tutor.id }, data: { payoutsEnabled: false } });
    // Stripe never affects listing (FEATURE_SPEC 2026-12-02 §5): only the Stripe option stops.
    expect((await ts.idChecks(w.safety, NOW))[0]).toMatchObject({ idStatus: "verified", listed: true, stripe: "setting_up", missing: [] });
    await expect(ts.decideIdCheck(w.safety, w.tutor.id, "verify")).rejects.toThrow(/Already approved/);
    await expect(ts.idChecks({ id: w.learner.id, roles: ["learner"] })).rejects.toThrow(/Trust & Safety only/);
  });

  it("the session log shows the library or Google Meet, with check-ins for library sessions", async () => {
    const w = await world();
    const online = await w.session(new Date(NOW.getTime() - 48 * HOUR), "captured");
    const library = await w.session(new Date(NOW.getTime() - 24 * HOUR), "captured");
    await db.tutoringSession.update({
      where: { id: library.id },
      data: { format: "in_person", locationKind: "public_place", location: "Oakton Library", meetUrl: null, learnerCheckInAt: library.startsAt },
    });
    const log = await ts.safetySessionLog(w.safety);
    expect(log.find((s) => s.id === online.id)).toMatchObject({ where: "Google Meet", checkIn: null });
    expect(log.find((s) => s.id === library.id)).toMatchObject({ where: "Oakton Library", meetUrl: null, checkIn: { tutor: null } });
    expect(log.find((s) => s.id === library.id)!.checkIn!.learner).toBeTruthy();
  });
});
