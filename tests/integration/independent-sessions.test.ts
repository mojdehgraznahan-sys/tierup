import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email/send";

const sent: Email[] = [];
vi.mock("@/server/email/send", () => ({
  sendEmail: async (e: Email) => void sent.push(e),
  sendEmailSafely: async (e: Email) => void sent.push(e),
}));

import { setMeetProvider } from "@/server/integrations/meet";
import { FakeMeetProvider } from "@/server/integrations/meet/fake";
import { setPayments } from "@/server/integrations/payments";
import { FakePaymentsProvider } from "@/server/integrations/payments/fake";
import { startCheckout, syncPayment } from "@/server/services/independent-booking";
import * as ind from "@/server/services/independent-sessions";
import { cancelSession, completeAndReview } from "@/server/services/lifecycle";
import { tutorHours } from "@/server/services/hours";
import { db, makeSubjects, resetDb, profileCreate } from "./helpers";

let pay: FakePaymentsProvider;
let meet: FakeMeetProvider;
const NOW = new Date("2026-12-01T12:00:00Z"); // Tuesday
const SLOT = new Date("2026-12-01T23:00:00Z"); // Tue 6 pm New York (11 h away)
const MIN = 60000;
const HOUR = 60 * MIN;

beforeEach(async () => {
  sent.length = 0;
  process.env.INDEPENDENT_PATH = "on";
  pay = new FakePaymentsProvider();
  meet = new FakeMeetProvider();
  setPayments(pay);
  setMeetProvider(meet);
  await resetDb();
});
afterEach(() => {
  delete process.env.INDEPENDENT_PATH;
  setPayments(null);
  setMeetProvider(null);
});
afterAll(() => db.$disconnect());

let n = 0;
async function person(role: "learner" | "tutor", born = "2000-01-01", subjectId?: string) {
  const email = `${role}${++n}@gmail.test`;
  const minor = born > "2008-12-01";
  return db.user.create({
    data: {
      email, name: `${role === "tutor" ? "Tia" : "Lee"} ${n}`, roles: [role], onboardedAt: NOW, formats: ["online"],
      birthDate: new Date(`${born}T00:00:00Z`), timeZone: "America/New_York", city: "Austin", region: "TX",
      paths: { create: { role, path: "independent" } },
      // Every evening 6–10 pm, so tests can book days apart.
      windows: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 18 * 60, endMinute: 22 * 60 })) },
      consent: minor ? { create: { parentEmail: `parent.${email}`, token: `t-${email}`, status: "approved" } } : undefined,
      ...(role === "tutor"
        ? {
            tutorStatus: { create: {} },
            tutorProfiles: { create: profileCreate("independent") },
            independentTutor: {
              create: { baseRateCents: 2500, payoutAccountRef: `acct_${n}`, payoutsEnabled: true, idVerificationStatus: "verified", googleAccountEmail: `tia.${n}@gmail.com`, addToCalendar: true },
            },
            independentSubjects: { create: [{ subjectId: subjectId! }] },
          }
        : {}),
    },
  });
}

async function world(learnerBorn = "2000-01-01") {
  const [algebra] = await makeSubjects("Algebra II");
  const tutor = await person("tutor", "2000-01-01", algebra!.id);
  const learner = await person("learner", learnerBorn);
  return { algebra: algebra!, tutor, learner };
}

/** Books and pays; returns the confirmed session. */
async function paidSession(w: Awaited<ReturnType<typeof world>>, startsAt = SLOT, now = NOW) {
  const before = meet.created.length;
  const { sessionId } = await startCheckout(w.learner.id, { tutorId: w.tutor.id, subjectId: w.algebra.id, startsAt: startsAt.toISOString(), durationMin: 60 }, now);
  expect(meet.created).toHaveLength(before); // never before payment
  const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } });
  pay.pay(s.paymentRef!);
  await syncPayment(sessionId);
  return db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } });
}

describe("Meet after payment (2i)", () => {
  it("is created once payment lands, with the tutor's calendar email, and everyone is told", async () => {
    const w = await world();
    const s = await paidSession(w);
    expect(s).toMatchObject({ status: "confirmed", paymentStatus: "held", meetAttempts: 1 });
    expect(s.meetUrl).toMatch(/^https:\/\/meet\.google\.com\//);
    expect(meet.created).toHaveLength(1);
    expect(meet.created[0]!.attendees.map((a) => a.email)).toEqual([w.learner.email, `tia.${n - 1}@gmail.com`]);
    expect(sent.map((e) => e.to).sort()).toEqual([w.learner.email, w.tutor.email].sort());
    expect(sent.find((e) => e.to === w.tutor.email)!.text).toContain("$22.50");

    // A second sync never makes a second meeting.
    await syncPayment(s.id);
    await ind.ensureMeet(s.id);
    expect(meet.created).toHaveLength(1);
  });

  it("emails the parent too when they paid", async () => {
    const w = await world("2010-03-01");
    await paidSession(w);
    expect(sent.map((e) => e.to)).toContain(`parent.${w.learner.email}`);
  });

  it("retries a failed Meet, then cancels and refunds after 3 tries", async () => {
    const w = await world();
    const create = vi.spyOn(meet, "createMeeting").mockRejectedValue(new Error("Google is down"));
    const s = await paidSession(w);
    expect(s).toMatchObject({ status: "confirmed", meetUrl: null, meetAttempts: 1 });
    await ind.retryMeets(NOW);
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).meetAttempts).toBe(2);
    await ind.retryMeets(NOW);
    const after = await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } });
    expect(after).toMatchObject({ status: "cancelled", paymentStatus: "refunded", meetAttempts: 3 });
    expect(pay.charges.get(s.paymentRef!)!.refundedCents).toBe(2650);
    expect(sent.some((e) => e.subject.startsWith("Refund"))).toBe(true);
    create.mockRestore();
  });
});

describe("after the session (2l)", () => {
  it("'It happened' releases the tutor's share; independent sessions never earn hours", async () => {
    const w = await world();
    const s = await paidSession(w);
    await expect(completeAndReview(w.learner.id, s.id, { happened: "yes", stars: 5 }, new Date(SLOT.getTime() - MIN))).rejects.toThrow("once the session has started");
    const result = await completeAndReview(w.learner.id, s.id, { happened: "yes", stars: 5 }, new Date(SLOT.getTime() + 61 * MIN));
    expect(result.toast).toContain("gets paid");
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "completed", confirmation: "happened", paymentStatus: "captured" });
    expect((await tutorHours(w.tutor.id, new Date(SLOT.getTime() + 2 * HOUR))).rows).toEqual([]);
  });

  it("'No-show' and 'Problem' hold the money and open a Trust & Safety review", async () => {
    const w = await world();
    const a = await paidSession(w);
    await completeAndReview(w.learner.id, a.id, { happened: "no_show" }, new Date(SLOT.getTime() + 61 * MIN));
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ confirmation: "no_show", paymentStatus: "disputed" });

    const b = await paidSession(w, new Date(SLOT.getTime() + 24 * HOUR));
    await completeAndReview(w.learner.id, b.id, { happened: "cut_short", stars: 2, comment: "Left after 10 minutes" }, new Date(SLOT.getTime() + 26 * HOUR));
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ confirmation: "problem", paymentStatus: "disputed" });

    const reports = await db.report.findMany({ where: { sessionId: { in: [a.id, b.id] } }, orderBy: { createdAt: "asc" } });
    expect(reports.map((r) => r.path)).toEqual(["independent", "independent"]);
    expect(reports[1]!.reason).toContain("refund review");
  });

  it("auto-confirms 48 h after the end with no answer", async () => {
    const w = await world();
    const s = await paidSession(w);
    const end = SLOT.getTime() + 60 * MIN;
    expect(await ind.autoConfirm(new Date(end + 47 * HOUR))).toEqual({ confirmed: 0 });
    expect(await ind.autoConfirm(new Date(end + 48 * HOUR + MIN))).toEqual({ confirmed: 1 });
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "completed", confirmation: "auto", paymentStatus: "captured" });
  });
});

describe("cancellation (rule 9)", () => {
  const FAR = new Date("2026-12-03T23:00:00Z"); // 2.5 days ahead

  it("learner, 24 h+ ahead: full refund and the Meet is cancelled", async () => {
    const w = await world();
    const s = await paidSession(w, FAR);
    const r = await cancelSession(w.learner.id, s.id, {}, NOW);
    expect(r.toast).toContain("refunded");
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "cancelled", paymentStatus: "refunded" });
    expect(pay.charges.get(s.paymentRef!)!.refundedCents).toBe(2650);
    expect(meet.cancelled).toEqual([s.calendarEventId]);
    expect(sent.find((e) => e.to === w.tutor.email && e.subject.startsWith("Cancelled"))!.text).toContain("full refund");
  });

  it("learner, under 24 h: no refund, the tutor is still paid", async () => {
    const w = await world();
    const s = await paidSession(w, SLOT);
    const r = await cancelSession(w.learner.id, s.id, {}, NOW);
    expect(r.toast).toContain("isn't refunded");
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "cancelled", paymentStatus: "captured" });
    expect(pay.charges.get(s.paymentRef!)!.refundedCents).toBeUndefined();
  });

  it("tutor cancels: always a full refund", async () => {
    const w = await world();
    const s = await paidSession(w, SLOT);
    await cancelSession(w.tutor.id, s.id, { reason: "Sick" }, NOW);
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ paymentStatus: "refunded" });
    expect(pay.charges.get(s.paymentRef!)!.refundedCents).toBe(2650);
  });
});

describe("'Not a fit' (first session, first 15 minutes)", () => {
  it("refunds the first session inside the window only", async () => {
    const w = await world();
    const s = await paidSession(w);
    await expect(ind.notAFit(w.learner.id, s.id, new Date(SLOT.getTime() - MIN))).rejects.toThrow("first 15 minutes");
    await expect(ind.notAFit(w.learner.id, s.id, new Date(SLOT.getTime() + 16 * MIN))).rejects.toThrow("first 15 minutes");
    await ind.notAFit(w.learner.id, s.id, new Date(SLOT.getTime() + 10 * MIN));
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "cancelled", paymentStatus: "refunded", confirmation: "problem" });
    expect(pay.charges.get(s.paymentRef!)!.refundedCents).toBe(2650);
  });

  it("isn't offered for a second session with the same tutor", async () => {
    const w = await world();
    const first = await paidSession(w);
    await completeAndReview(w.learner.id, first.id, { happened: "yes", stars: 5 }, new Date(SLOT.getTime() + 61 * MIN));
    const second = await paidSession(w, new Date(SLOT.getTime() + 24 * HOUR));
    await expect(ind.notAFit(w.learner.id, second.id, new Date(SLOT.getTime() + 24 * HOUR + 5 * MIN))).rejects.toThrow("first session");
  });
});

describe("helpers", () => {
  it("builds an Add to Google Calendar link", () => {
    const url = new URL(ind.googleCalendarUrl({ title: "Algebra II with Tia", startsAt: SLOT, durationMin: 60, meetUrl: "https://meet.google.com/abc-defg-hij" }));
    expect(url.searchParams.get("dates")).toBe("20261201T230000Z/20261202T000000Z");
    expect(url.searchParams.get("location")).toBe("https://meet.google.com/abc-defg-hij");
  });
});
