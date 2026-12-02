import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email/send";

const sent: Email[] = [];
vi.mock("@/server/email/send", () => ({
  sendEmail: async (e: Email) => void sent.push(e),
  sendEmailSafely: async (e: Email) => void sent.push(e),
}));

import { setPayments } from "@/server/integrations/payments";
import { FakePaymentsProvider } from "@/server/integrations/payments/fake";
import { independentOpenStarts } from "@/server/services/availability";
import * as b from "@/server/services/independent-booking";
import { createReport } from "@/server/services/reports";
import { reportsQueue } from "@/server/services/moderation";
import { handlePaymentsEvent } from "@/server/services/stripe-webhooks";
import { getOrCreatePreBookingThread } from "@/server/services/threads";
import { db, makeSchool, makeSubjects, resetDb, profileCreate } from "./helpers";

let fake: FakePaymentsProvider;
const NOW = new Date("2026-12-01T12:00:00Z"); // Tuesday morning
const SLOT = "2026-12-01T23:00:00.000Z"; // Tue 6 pm New York
const TUE_EVENING = [{ weekday: 2, startMinute: 18 * 60, endMinute: 21 * 60 }];

beforeEach(async () => {
  sent.length = 0;
  process.env.INDEPENDENT_PATH = "on";
  fake = new FakePaymentsProvider();
  setPayments(fake);
  await resetDb();
});
afterEach(() => {
  delete process.env.INDEPENDENT_PATH;
  setPayments(null);
});
afterAll(() => db.$disconnect());

let n = 0;
async function person(role: "learner" | "tutor", opts: { born?: string; schoolId?: string | null; consent?: "approved" | "pending"; rate?: number; subjectIds?: string[] } = {}) {
  const email = `${role}${++n}@gmail.test`;
  return db.user.create({
    data: {
      email, name: `${role === "tutor" ? "Tia" : "Lee"} ${n}`, roles: [role], onboardedAt: NOW, formats: ["online"],
      birthDate: new Date(`${opts.born ?? "2000-01-01"}T00:00:00Z`), city: "Austin", region: "TX", timeZone: "America/New_York",
      schoolId: opts.schoolId ?? null,
      paths: { create: { role, path: "independent" } },
      windows: { create: TUE_EVENING },
      consent: opts.consent ? { create: { parentEmail: `parent.${email}`, token: `t-${email}`, status: opts.consent } } : undefined,
      ...(role === "tutor"
        ? {
            tutorStatus: { create: {} },
            tutorProfiles: { create: profileCreate("independent") },
            independentTutor: {
              create: { volunteerOn: false, paidOn: true, payStripeOn: true, payDirectOn: false, baseRateCents: opts.rate ?? 2500, payoutAccountRef: `acct_${n}`, payoutsEnabled: true, idVerificationStatus: "verified" },
            },
            independentSubjects: { create: (opts.subjectIds ?? []).map((subjectId) => ({ subjectId })) },
          }
        : {}),
    },
  });
}

async function world() {
  const [algebra, geometry] = await makeSubjects("Algebra II", "Geometry");
  const tutor = await person("tutor", { subjectIds: [algebra!.id, geometry!.id] });
  await db.independentTutorSubject.update({ where: { tutorId_subjectId: { tutorId: tutor.id, subjectId: geometry!.id } }, data: { rateCents: 3500 } });
  const learner = await person("learner");
  return { algebra: algebra!, geometry: geometry!, tutor, learner };
}

const checkout = (learnerId: string, tutorId: string, subjectId: string, durationMin: 30 | 60 = 60, startsAt = SLOT) =>
  b.startCheckout(learnerId, { tutorId, subjectId, startsAt, durationMin }, NOW);

describe("browse and profile (2g, 2k)", () => {
  it("lists bookable tutors with rates, filters by price, and hides tutors from the learner's own school", async () => {
    const w = await world();
    const cheap = await person("tutor", { rate: 1500, subjectIds: [w.algebra.id] });
    const notSetUp = await person("tutor", { subjectIds: [w.algebra.id] });
    await db.independentTutorProfile.update({ where: { tutorId: notSetUp.id }, data: { idVerificationStatus: "pending" } });

    const all = await b.browseIndependent(w.learner.id, { subjectId: w.algebra.id }, NOW);
    expect(all.map((c) => [c.id, c.rateCents])).toEqual([[cheap.id, 1500], [w.tutor.id, 2500]]);
    expect(all[0]!.next?.label).toBe("Tue 6:00 PM");
    expect((await b.browseIndependent(w.learner.id, { subjectId: w.geometry.id }, NOW))[0]!.rateCents).toBe(3500);
    expect(await b.browseIndependent(w.learner.id, { minCents: 2000, maxCents: 3000 }, NOW)).toHaveLength(1);

    const school = await makeSchool();
    await db.user.update({ where: { id: w.learner.id }, data: { schoolId: school.id } });
    await db.user.update({ where: { id: cheap.id }, data: { schoolId: school.id } });
    expect((await b.browseIndependent(w.learner.id, {}, NOW)).map((c) => c.id)).toEqual([w.tutor.id]);
    expect(await b.independentProfile(w.learner.id, cheap.id)).toBeNull();
  });

  it("asks school-only learners to add the path first", async () => {
    const w = await world();
    await db.pathProfile.updateMany({ where: { userId: w.learner.id }, data: { path: "school" } });
    const profile = await b.independentProfile(w.learner.id, w.tutor.id);
    expect(profile!.canBook).toContain("Add the independent path");
    await expect(checkout(w.learner.id, w.tutor.id, w.algebra.id)).rejects.toThrow("Add the independent path");
  });
});

describe("checkout (2h)", () => {
  it("holds the slot at the booked rate and creates the charge", async () => {
    const w = await world();
    const { sessionId, parentPays } = await checkout(w.learner.id, w.tutor.id, w.geometry.id, 30);
    expect(parentPays).toBe(false);
    const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId }, include: { thread: true } });
    expect(s).toMatchObject({
      path: "independent", status: "requested", paymentStatus: "pending", format: "online", durationMin: 30,
      rateCentsAtBooking: 3500, priceCents: 1750, serviceFeeCents: 150, platformFeeCents: 175, payToken: null,
    });
    expect(s.thread.path).toBe("independent");
    expect(s.holdExpiresAt!.getTime() - NOW.getTime()).toBe(b.SELF_PAY_HOLD_MIN * 60000);
    expect(fake.charges.get(s.paymentRef!)).toMatchObject({ amountCents: 1900, sessionId, receiptEmail: w.learner.email });

    // The held slot is gone for everyone.
    expect((await independentOpenStarts(w.learner.id, w.tutor.id, 30, NOW)).map((d) => d.toISOString())).not.toContain(SLOT);
    const other = await person("learner");
    await expect(checkout(other.id, w.tutor.id, w.algebra.id, 30)).rejects.toThrow("just taken");

    // A later rate change never touches this booking.
    await db.independentTutorSubject.update({ where: { tutorId_subjectId: { tutorId: w.tutor.id, subjectId: w.geometry.id } }, data: { rateCents: 5000 } });
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).rateCentsAtBooking).toBe(3500);
  });

  it("rejects times that aren't open", async () => {
    const w = await world();
    await expect(checkout(w.learner.id, w.tutor.id, w.algebra.id, 60, "2026-12-01T22:00:00.000Z")).rejects.toThrow("isn't open");
    await expect(checkout(w.learner.id, w.tutor.id, "nope", 60)).rejects.toThrow("doesn't teach");
  });

  it("confirms on payment (return or webhook), once", async () => {
    const w = await world();
    const { sessionId } = await checkout(w.learner.id, w.tutor.id, w.algebra.id);
    const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(await b.clientSecretFor({ learnerId: w.learner.id, sessionId })).toBe(`${s.paymentRef}_secret`);

    fake.pay(s.paymentRef!);
    expect(await handlePaymentsEvent({ id: "evt_pi", type: "payment.updated", paymentId: s.paymentRef! })).toBe("handled");
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).toMatchObject({ status: "confirmed", paymentStatus: "held", holdExpiresAt: null });
    await b.syncPayment(sessionId);
    expect(await b.clientSecretFor({ learnerId: w.learner.id, sessionId })).toBeNull();
    expect((await b.checkoutView({ learnerId: w.learner.id, sessionId }))!.awaitingPayment).toBe(false);
  });

  it("releases unpaid holds, and refunds a payment that lands too late", async () => {
    const w = await world();
    const { sessionId } = await checkout(w.learner.id, w.tutor.id, w.algebra.id);
    const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(await b.expireCheckouts(new Date(NOW.getTime() + 60_000))).toEqual({ released: 0 });
    expect(await b.expireCheckouts(new Date(NOW.getTime() + 21 * 60_000))).toEqual({ released: 1 });
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).toMatchObject({ status: "cancelled", paymentStatus: "none" });
    expect(fake.charges.get(s.paymentRef!)!.status).toBe("canceled");

    // Stripe confirmed it in the same moment anyway: refund in full.
    fake.charges.get(s.paymentRef!)!.status = "succeeded";
    await b.syncPayment(sessionId);
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).toMatchObject({ status: "cancelled", paymentStatus: "refunded" });
    expect(fake.charges.get(s.paymentRef!)!.refundedCents).toBe(2650);
  });

  it("'Change' releases the hold", async () => {
    const w = await world();
    const { sessionId } = await checkout(w.learner.id, w.tutor.id, w.algebra.id);
    expect(await b.cancelCheckout(w.learner.id, sessionId)).toEqual({ tutorId: w.tutor.id });
    expect((await independentOpenStarts(w.learner.id, w.tutor.id, 60, NOW)).map((d) => d.toISOString())).toContain(SLOT);
  });
});

describe("under-18 learners (rule 11)", () => {
  it("need an approved consent, and the parent pays from their own link", async () => {
    const w = await world();
    const kid = await person("learner", { born: "2010-05-01", consent: "pending" });
    await expect(checkout(kid.id, w.tutor.id, w.algebra.id)).rejects.toThrow("parent approves");

    await db.parentConsent.update({ where: { studentId: kid.id }, data: { status: "approved" } });
    const { sessionId, parentPays } = await checkout(kid.id, w.tutor.id, w.algebra.id);
    expect(parentPays).toBe(true);
    const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(s.payToken).toBeTruthy();
    // 12 h, but ending 30 min before the start.
    expect(s.holdExpiresAt!.toISOString()).toBe("2026-12-01T22:30:00.000Z");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(`parent.${kid.email}`);
    expect(sent[0]!.text).toContain(`/pay/${s.payToken}`);
    expect(fake.charges.get(s.paymentRef!)!.receiptEmail).toBe(`parent.${kid.email}`);

    // The learner can't pay it; the parent's link can.
    expect(await b.clientSecretFor({ learnerId: kid.id, sessionId })).toBeNull();
    expect(await b.clientSecretFor({ payToken: s.payToken! })).toBe(`${s.paymentRef}_secret`);
    expect((await b.checkoutView({ payToken: s.payToken! }))!.parentPays).toBe(true);
  });
});

describe("chats and reports on the independent path", () => {
  it("are separate from school chats and go to Trust & Safety", async () => {
    const w = await world();
    const school = await makeSchool("Home High", ["home.test"]);
    const staff = await db.user.create({ data: { email: "ms@home.test", roles: ["staff"], schoolId: school.id, onboardedAt: NOW } });
    await db.user.updateMany({ where: { id: { in: [w.learner.id, w.tutor.id] } }, data: { schoolId: null } });
    await db.user.update({ where: { id: w.learner.id }, data: { schoolId: school.id } });

    const thread = await getOrCreatePreBookingThread(w.learner.id, { tutorId: w.tutor.id, subjectId: w.geometry.id, path: "independent" });
    expect(thread).toMatchObject({ path: "independent", subjectId: w.geometry.id });
    expect((await getOrCreatePreBookingThread(w.learner.id, { tutorId: w.tutor.id, subjectId: w.geometry.id, path: "independent" })).id).toBe(thread.id);

    const report = await createReport(w.learner.id, { threadId: thread.id, reason: "Made me uncomfortable" });
    expect(report.path).toBe("independent");
    const fromProfile = await createReport(w.learner.id, { againstUserId: w.tutor.id, reason: "Something else", path: "independent" });
    expect(fromProfile.path).toBe("independent");
    expect(await reportsQueue(staff)).toEqual([]);
  });
});
