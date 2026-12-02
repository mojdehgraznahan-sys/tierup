// Paid or volunteer on the independent path (FEATURE_SPEC.md §3 rules 1–4, listing, the free-session cap).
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
import { independentListedWhere } from "@/server/policies/discoverability";
import { isIndependentListed } from "@/server/policies/independent";
import { browseIndependent, freeSessionLimit, matchIndependent, startCheckout, syncPayment } from "@/server/services/independent-booking";
import * as ind from "@/server/services/independent-sessions";
import { setMode, setupView } from "@/server/services/independent-setup";
import { completeAndReview } from "@/server/services/lifecycle";
import { handlePaymentsEvent } from "@/server/services/stripe-webhooks";
import { bookedView } from "@/server/services/booking";
import { upcomingForLearner } from "@/server/services/sessions";
import { sendMessage } from "@/server/services/messaging";
import * as ts from "@/server/services/trust-safety";
import { db, linkGmail, makeSubjects, profileCreate, resetDb } from "./helpers";

let pay: FakePaymentsProvider;
let meet: FakeMeetProvider;
const NOW = new Date("2026-12-01T12:00:00Z"); // Tuesday
const SLOT = new Date("2026-12-01T23:00:00Z"); // Tue 6 pm New York
const DAY = 86400000;
const MIN = 60000;
const HOUR = 60 * MIN;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  sent.length = 0;
  process.env.INDEPENDENT_PATH = "on";
  pay = new FakePaymentsProvider();
  meet = new FakeMeetProvider();
  setPayments(pay);
  setMeetProvider(meet);
  await resetDb();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.INDEPENDENT_PATH;
  setPayments(null);
  setMeetProvider(null);
});
afterAll(() => db.$disconnect());

let n = 0;
type TutorOpts = { mode?: "paid" | "volunteer"; stripe?: boolean; rate?: number | null; id?: "verified" | "pending"; formats?: ("online" | "in_person")[] };

async function tutor(subjectId: string, o: TutorOpts = {}) {
  const i = ++n;
  const stripe = o.stripe ?? (o.mode ?? "paid") === "paid";
  const acct = stripe ? await pay.createPayoutAccount({ email: `t${i}@gmail.test`, tutorId: `t${i}` }) : null;
  if (acct) pay.completeOnboarding(acct);
  return db.user.create({
    data: {
      email: `tutor${i}@gmail.test`, name: `Tia ${i}`, roles: ["tutor"], onboardedAt: NOW, formats: o.formats ?? ["online"],
      birthDate: new Date("2000-01-01T00:00:00Z"), timeZone: "America/New_York", city: "Fairfax", region: "VA",
      paths: { create: { role: "tutor", path: "independent" } },
      windows: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 18 * 60, endMinute: 22 * 60 })) },
      tutorStatus: { create: {} },
      tutorProfiles: { create: profileCreate("independent") },
      independentTutor: {
        create: {
          mode: o.mode ?? "paid",
          baseRateCents: o.rate === undefined ? ((o.mode ?? "paid") === "paid" ? 2500 : null) : o.rate,
          payoutAccountRef: acct,
          payoutsEnabled: !!acct,
          idVerificationStatus: o.id ?? "verified",
          formats: o.formats ?? ["online"],
        },
      },
      independentSubjects: { create: [{ subjectId }] },
    },
  });
}

async function learner(born = "2000-01-01") {
  const i = ++n;
  const email = `learner${i}@gmail.test`;
  const minor = born > "2008-12-01";
  return db.user.create({
    data: {
      email, name: `Lee ${i}`, roles: ["learner"], onboardedAt: NOW, formats: ["online"],
      birthDate: new Date(`${born}T00:00:00Z`), timeZone: "America/New_York", city: "Fairfax", region: "VA",
      paths: { create: { role: "learner", path: "independent" } },
      windows: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 18 * 60, endMinute: 22 * 60 })) },
      consent: minor ? { create: { parentEmail: `parent.${email}`, token: `t-${email}`, status: "approved" } } : undefined,
    },
  });
}

async function subject() {
  const [s] = await makeSubjects(`Spanish ${++n}`);
  return s!;
}

const book = (learnerId: string, tutorId: string, subjectId: string, startsAt = SLOT, now = NOW) =>
  startCheckout(learnerId, { tutorId, subjectId, startsAt: startsAt.toISOString(), durationMin: 60 }, now);
const session = (id: string) => db.tutoringSession.findUniqueOrThrow({ where: { id } });

async function listed(id: string) {
  const [viaQuery, user] = await Promise.all([
    db.user.count({ where: { id, ...independentListedWhere() } }),
    db.user.findUniqueOrThrow({ where: { id }, include: { paths: true, independentTutor: true, consent: true, tutorStatus: true, tutorProfiles: true } }),
  ]);
  expect(viaQuery === 1).toBe(isIndependentListed(user));
  return viaQuery === 1;
}

// ─── Listing ─────────────────────────────────────────────────────────────────

describe("listing (FEATURE_SPEC §1)", () => {
  it("lists a verified volunteer with no rate and no Stripe; a paid tutor needs both", async () => {
    const s = await subject();
    expect(await listed((await tutor(s.id, { mode: "volunteer" })).id)).toBe(true);
    expect(await listed((await tutor(s.id, { mode: "paid" })).id)).toBe(true);
    expect(await listed((await tutor(s.id, { mode: "paid", stripe: false })).id)).toBe(false);
    expect(await listed((await tutor(s.id, { mode: "paid", rate: null })).id)).toBe(false);
  });

  it("still needs the ID check, a complete profile and no pause, in both modes", async () => {
    const s = await subject();
    for (const mode of ["paid", "volunteer"] as const) {
      expect(await listed((await tutor(s.id, { mode, id: "pending" })).id)).toBe(false);
      const t = await tutor(s.id, { mode });
      await db.tutorProfile.updateMany({ where: { userId: t.id }, data: { completeness: 80 } });
      expect(await listed(t.id)).toBe(false);
      const p = await tutor(s.id, { mode });
      await db.tutorStatus.update({ where: { tutorId: p.id }, data: { pausedIndependent: true } });
      expect(await listed(p.id)).toBe(false);
    }
  });

  it("shows volunteers as free in browse and match, and the free-only filter keeps just them", async () => {
    const s = await subject();
    const vol = await tutor(s.id, { mode: "volunteer" });
    const paid = await tutor(s.id, { mode: "paid" });
    const l = await learner();
    const cards = await browseIndependent(l.id, { subjectId: s.id }, NOW);
    expect(cards.map((c) => [c.id, c.rateCents, c.volunteer])).toEqual([
      [vol.id, 0, true],
      [paid.id, 2500, false],
    ]);
    expect((await browseIndependent(l.id, { subjectId: s.id, maxCents: 0 }, NOW)).map((c) => c.id)).toEqual([vol.id]);
    const matches = await matchIndependent(l.id, s.id, 3, NOW);
    expect(matches.find((m) => m.id === vol.id)!.reasons).toContain("Volunteer, so it’s free");
  });

  it("drops rate and payout from a volunteer's setup checklist", async () => {
    const s = await subject();
    const v = await tutor(s.id, { mode: "volunteer" });
    expect((await setupView(v.id)).steps.map((x) => x.key)).toEqual(["profile", "id"]);
  });
});

// ─── Rule 1: the price comes only from the mode at booking ──────────────────

describe("rule 1: pricing at booking", () => {
  it("a volunteer booking is confirmed and free, never creates a charge, and gets its Meet at once", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    const charge = vi.spyOn(pay, "createCharge");
    const r = await book(l.id, t.id, s.id);
    expect(r).toMatchObject({ volunteer: true, parentPays: false });
    expect(charge).not.toHaveBeenCalled();
    const row = await session(r.sessionId);
    expect(row).toMatchObject({
      status: "confirmed", pricingMode: "volunteer", paymentStatus: "none", paymentRef: null, holdExpiresAt: null, payToken: null,
      priceCents: null, serviceFeeCents: null, platformFeeCents: null, rateCentsAtBooking: null,
    });
    expect(row.meetUrl).toMatch(/^https:\/\/meet\.google\.com\//);
    expect(meet.created).toHaveLength(1);
    expect(meet.created[0]!.description).toContain("free (volunteer)");
    expect(sent.find((e) => e.to === l.email)!.text).toContain("Free · volunteer");
    expect(sent.find((e) => e.to === t.email)!.text).toContain("volunteer log");
  });

  it("a paid booking always creates the charge, and gets its Meet only after payment", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "paid" });
    const l = await learner();
    const r = await book(l.id, t.id, s.id);
    expect(r.volunteer).toBe(false);
    const row = await session(r.sessionId);
    expect(row).toMatchObject({ status: "requested", pricingMode: "paid", paymentStatus: "pending", priceCents: 2500, serviceFeeCents: 150, platformFeeCents: 250 });
    expect(pay.charges.get(row.paymentRef!)!.amountCents).toBe(2650);
    expect(meet.created).toHaveLength(0);
    pay.pay(row.paymentRef!);
    await syncPayment(row.id);
    expect(meet.created).toHaveLength(1);
  });

  it("an under-18 learner's parent gets a heads-up for a free booking, with nothing to approve", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer" });
    const l = await learner("2011-05-05");
    await book(l.id, t.id, s.id);
    const parent = sent.find((e) => e.to === `parent.${l.email}`)!;
    expect(parent.subject).toContain("free");
    expect(parent.text).toContain("nothing to approve");
    expect(parent.text).not.toContain("/pay/");
  });
});

// ─── Rule 2: a mode switch never changes booked sessions ────────────────────

describe("rule 2: switching modes", () => {
  it("paid → volunteer: the booked session keeps its price; the next booking is free", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "paid" });
    const l = await learner();
    const first = await book(l.id, t.id, s.id);
    const before = await session(first.sessionId);
    expect((await setMode(t.id, { mode: "volunteer" }, NOW)).toast).toContain("New bookings are free");
    expect(await session(first.sessionId)).toEqual(before);
    const second = await book(l.id, t.id, s.id, new Date(SLOT.getTime() + DAY));
    expect(await session(second.sessionId)).toMatchObject({ pricingMode: "volunteer", priceCents: null });
    // The rate is kept, so switching back pre-fills it.
    expect((await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).baseRateCents).toBe(2500);
  });

  it("volunteer → paid (Stripe ready): the booked session stays free; the next one is paid", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer", stripe: true, rate: 2000 });
    const l = await learner();
    const first = await book(l.id, t.id, s.id);
    await setMode(t.id, { mode: "paid" }, NOW);
    expect(await session(first.sessionId)).toMatchObject({ pricingMode: "volunteer", priceCents: null, paymentStatus: "none" });
    const second = await book(l.id, t.id, s.id, new Date(SLOT.getTime() + DAY));
    expect(await session(second.sessionId)).toMatchObject({ pricingMode: "paid", priceCents: 2000 });
  });
});

// ─── Rule 3: paid needs Stripe ready ────────────────────────────────────────

describe("rule 3: Stripe before paid", () => {
  it("switching to paid without Stripe keeps the tutor listed as a volunteer until Stripe is ready", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer", rate: null });
    await expect(setMode(t.id, { mode: "paid" }, NOW)).rejects.toThrow("Set an hourly rate first.");
    const r = await setMode(t.id, { mode: "paid", rateCents: 3000 }, NOW);
    expect(r.stripeNeeded).toBe(true);
    let p = await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } });
    expect(p).toMatchObject({ mode: "volunteer", baseRateCents: 3000 });
    expect(p.paidRequestedAt).not.toBeNull();
    expect(await listed(t.id)).toBe(true);
    expect((await setupView(t.id)).paidPending).toBe(true);
    const l = await learner();
    const free = await book(l.id, t.id, s.id);
    expect((await session(free.sessionId)).pricingMode).toBe("volunteer");

    // Stripe onboarding finishes: the account.updated webhook flips them to paid.
    const acct = await pay.createPayoutAccount({ email: t.email, tutorId: t.id });
    await db.independentTutorProfile.update({ where: { tutorId: t.id }, data: { payoutAccountRef: acct } });
    pay.completeOnboarding(acct);
    expect(await handlePaymentsEvent({ id: "evt_flip", type: "account.updated", accountId: acct })).toBe("handled");
    p = await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } });
    expect(p).toMatchObject({ mode: "paid", paidRequestedAt: null, payoutsEnabled: true });
    expect(await listed(t.id)).toBe(true);
    // The booked free session is untouched.
    expect((await session(free.sessionId)).pricingMode).toBe("volunteer");
  });

  it("a paid tutor whose Stripe stops working is hidden and can't be booked (never silently made a volunteer)", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "paid" });
    const acct = (await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).payoutAccountRef!;
    pay.accounts.get(acct)!.payoutsEnabled = false;
    await handlePaymentsEvent({ id: "evt_off", type: "account.updated", accountId: acct });
    expect((await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).mode).toBe("paid");
    expect(await listed(t.id)).toBe(false);
    const l = await learner();
    await expect(book(l.id, t.id, s.id)).rejects.toThrow("isn't available for booking");
  });
});

// ─── Rule 4: volunteer hours, once per session ──────────────────────────────

describe("rule 4: volunteer hours", () => {
  async function bookedFree(o: TutorOpts = {}) {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer", ...o });
    const l = await learner();
    const { sessionId } = await book(l.id, t.id, s.id);
    return { s, t, l, sessionId };
  }
  const entries = (sessionId: string) => db.volunteerHourEntry.findMany({ where: { sessionId } });

  it('"It happened" adds the booked minutes once; the auto-confirm job adds nothing more', async () => {
    const { t, l, sessionId } = await bookedFree();
    const after = new Date(SLOT.getTime() + 61 * MIN);
    const r = await completeAndReview(l.id, sessionId, { happened: "yes", stars: 5, tags: [] }, after);
    expect(r.toast).toContain("volunteer log");
    expect(await entries(sessionId)).toMatchObject([{ tutorId: t.id, minutes: 60, source: "learner_confirmed" }]);
    expect(await session(sessionId)).toMatchObject({ status: "completed", confirmation: "happened", paymentStatus: "none" });
    expect(sent.find((e) => e.to === t.email && e.subject.includes("volunteer log"))!.subject).toBe("1h added to your volunteer log");
    await ind.autoConfirm(new Date(SLOT.getTime() + 60 * MIN + 49 * HOUR));
    expect(await entries(sessionId)).toHaveLength(1);
    // A direct second insert is a no-op too (sessionId is unique).
    expect(await db.$transaction((tx) => ind.addVolunteerHours(tx, { id: sessionId, tutorId: t.id, durationMin: 60 }, "trust_safety", NOW))).toBe(false);
  });

  it('"No-show" or "Problem" adds no hours and opens a Trust & Safety report', async () => {
    for (const happened of ["no_show", "cut_short"] as const) {
      const { t, l, sessionId } = await bookedFree();
      const r = await completeAndReview(l.id, sessionId, { happened, ...(happened === "no_show" ? {} : { stars: 2 }), tags: [] }, new Date(SLOT.getTime() + 61 * MIN));
      expect(r.toast).toBe("Thanks. Trust & Safety will follow up.");
      expect(await entries(sessionId)).toHaveLength(0);
      expect(await db.report.count({ where: { sessionId, path: "independent", againstUserId: t.id } })).toBe(1);
      expect((await session(sessionId)).paymentStatus).toBe("none");
      await db.tutoringSession.deleteMany({});
    }
  });

  it("auto-confirms after 48 h only when both checked in at the library", async () => {
    const lib = await db.publicPlace.create({ data: { name: "Oakton Library", address: "10304 Lynnhaven Pl", city: "Oakton", state: "VA", zip: "22124" } });
    for (const both of [true, false]) {
      const s = await subject();
      const t = await tutor(s.id, { mode: "volunteer", formats: ["in_person"] });
      await db.tutorPlace.create({ data: { tutorId: t.id, publicPlaceId: lib.id } });
      const l = await learner();
      const { sessionId } = await startCheckout(l.id, { tutorId: t.id, subjectId: s.id, startsAt: SLOT.toISOString(), durationMin: 60, format: "in_person", placeId: lib.id }, NOW);
      await db.tutoringSession.update({ where: { id: sessionId }, data: { learnerCheckInAt: SLOT, tutorCheckInAt: both ? SLOT : null } });
      await ind.autoConfirm(new Date(SLOT.getTime() + 60 * MIN + 47 * HOUR));
      expect(await entries(sessionId)).toHaveLength(0);
      const r = await ind.autoConfirm(new Date(SLOT.getTime() + 60 * MIN + 48 * HOUR + MIN));
      expect(r.volunteerConfirmed).toBe(both ? 1 : 0);
      expect(await entries(sessionId)).toMatchObject(both ? [{ source: "auto_attendance", minutes: 60 }] : []);
      expect((await session(sessionId)).status).toBe(both ? "completed" : "confirmed");
    }
  });

  it("auto-confirms an online session only when both were in the Meet for 80% of the slot", async () => {
    for (const [tutorMinutes, expected] of [[48, 1], [47, 0]] as const) {
      const { t, l, sessionId } = await bookedFree();
      await db.meetAttendance.createMany({
        data: [
          { sessionId, userId: l.id, joinedAt: SLOT, leftAt: new Date(SLOT.getTime() + 60 * MIN) },
          { sessionId, userId: t.id, joinedAt: new Date(SLOT.getTime() - 5 * MIN), leftAt: new Date(SLOT.getTime() + tutorMinutes * MIN) },
        ],
      });
      const r = await ind.autoConfirm(new Date(SLOT.getTime() + 60 * MIN + 48 * HOUR + MIN));
      expect(r.volunteerConfirmed).toBe(expected);
      expect(await entries(sessionId)).toHaveLength(expected);
      await db.tutoringSession.deleteMany({});
    }
  });
});

// ─── The one-free-session cap (decided 2026-12-01) ──────────────────────────

describe("one free session at a time", () => {
  it("refuses a second upcoming free session, even with another volunteer; paid bookings are fine", async () => {
    const s = await subject();
    const v1 = await tutor(s.id, { mode: "volunteer" });
    const v2 = await tutor(s.id, { mode: "volunteer" });
    const paid = await tutor(s.id, { mode: "paid" });
    const l = await learner();
    const first = await book(l.id, v1.id, s.id);
    expect(await freeSessionLimit(l.id, NOW)).toMatchObject({ threadId: (await session(first.sessionId)).threadId });
    await expect(book(l.id, v2.id, s.id, new Date(SLOT.getTime() + DAY))).rejects.toThrow(/You already have a free session booked \(Tia \d+/);
    await expect(book(l.id, paid.id, s.id, new Date(SLOT.getTime() + DAY))).resolves.toMatchObject({ volunteer: false });
  });

  it("frees up once the session is over or cancelled", async () => {
    const s = await subject();
    const v = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    const first = await book(l.id, v.id, s.id);
    await ind.cancelIndependent(l.id, first.sessionId, null, NOW);
    expect(await freeSessionLimit(l.id, NOW)).toBeNull();
    await book(l.id, v.id, s.id, new Date(SLOT.getTime() + DAY));
    // Over: the day after, the cap no longer counts it.
    expect(await freeSessionLimit(l.id, new Date(SLOT.getTime() + DAY + 61 * MIN))).toBeNull();
  });

  it("lets only one of two simultaneous free bookings through", async () => {
    const s = await subject();
    const v1 = await tutor(s.id, { mode: "volunteer" });
    const v2 = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    const results = await Promise.allSettled([book(l.id, v1.id, s.id), book(l.id, v2.id, s.id, new Date(SLOT.getTime() + DAY))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.tutoringSession.count({ where: { learnerId: l.id, pricingMode: "volunteer" } })).toBe(1);
  });
});

// ─── Cancellation and money ─────────────────────────────────────────────────

describe("volunteer cancellation", () => {
  it("involves no money; a late learner cancellation is flagged in the toast", async () => {
    const s = await subject();
    const v = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    const { sessionId } = await book(l.id, v.id, s.id);
    const refund = vi.spyOn(pay, "refundCharge");
    const r = await ind.cancelIndependent(l.id, sessionId, null, new Date(SLOT.getTime() - 2 * HOUR));
    expect(r.toast).toContain("reliability");
    expect(refund).not.toHaveBeenCalled();
    expect(await session(sessionId)).toMatchObject({ status: "cancelled", paymentStatus: "none" });
    expect(sent.find((e) => e.to === v.email && e.subject.toLowerCase().includes("cancel"))!.text).not.toMatch(/refund/i);
  });
});

// ─── Meet attendance (M3) ───────────────────────────────────────────────────

describe("Meet attendance sync", () => {
  it("reads who was in the Meet once the call is over, matched by Google account; then auto-confirm can use it", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    await linkGmail(t.id);
    await linkGmail(l.id);
    const { sessionId } = await book(l.id, t.id, s.id);
    const row = await session(sessionId);
    const end = SLOT.getTime() + 60 * MIN;
    meet.attendance.set(row.meetSpaceName!, [
      { googleUserId: `g-${l.id}`, displayName: "Lee", joinedAt: SLOT, leftAt: new Date(end) },
      { googleUserId: `g-${t.id}`, displayName: "Tia", joinedAt: new Date(SLOT.getTime() + 2 * MIN), leftAt: new Date(end) },
      // A guest with another account: never counted.
      { googleUserId: "g-someone-else", displayName: "Guest", joinedAt: SLOT, leftAt: new Date(end) },
    ]);
    // Not yet: the call needs to be over (plus a few minutes).
    expect(await ind.syncMeetAttendance(new Date(end + 5 * MIN))).toEqual({ synced: 0 });
    expect(await ind.syncMeetAttendance(new Date(end + 20 * MIN))).toEqual({ synced: 1 });
    const att = await db.meetAttendance.findMany({ where: { sessionId }, orderBy: { joinedAt: "asc" } });
    expect(att.map((a) => a.userId).sort()).toEqual([l.id, t.id].sort());
    // Once only.
    expect(await ind.syncMeetAttendance(new Date(end + 40 * MIN))).toEqual({ synced: 0 });
    const r = await ind.autoConfirm(new Date(end + 48 * HOUR + MIN));
    expect(r.volunteerConfirmed).toBe(1);
    expect(await db.volunteerHourEntry.count({ where: { sessionId, source: "auto_attendance" } })).toBe(1);
  });
});

// ─── What learners and tutors see (M3) ──────────────────────────────────────

describe("volunteer session views", () => {
  it("show free (volunteer) instead of a price, and the booked page tags it", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    const { sessionId } = await book(l.id, t.id, s.id);
    const [mine] = await upcomingForLearner(l.id, "independent");
    expect(mine!.priceText).toBe("free (volunteer)");
    const booked = await bookedView(l.id, sessionId);
    expect(booked).toMatchObject({ volunteer: true, paid: null, awaitingPayment: false });
  });

  it("nudge the learner to confirm a volunteer session after it ends", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    await book(l.id, t.id, s.id);
    sent.length = 0;
    expect(await ind.confirmNudges(new Date(SLOT.getTime() + 61 * MIN))).toEqual({ sent: 1 });
    expect(sent[0]!.to).toBe(l.email);
  });
});

// ─── Trust & Safety (M4) ────────────────────────────────────────────────────

describe("Trust & Safety", () => {
  const staff = () => db.user.create({ data: { email: `ts${++n}@tierup.test`, name: "Sam Safety", roles: ["trust_safety"], onboardedAt: NOW } });

  it("ID checks show the mode, and a volunteer's Stripe payout isn't needed for listing", async () => {
    const s = await subject();
    const vol = await tutor(s.id, { mode: "volunteer" });
    const paid = await tutor(s.id, { mode: "paid", stripe: false });
    const rows = await ts.idChecks(await staff(), NOW);
    expect(rows.find((r) => r.id === vol.id)).toMatchObject({ mode: "volunteer", listed: true, missing: [] });
    expect(rows.find((r) => r.id === paid.id)).toMatchObject({ mode: "paid", listed: false, missing: ["payout"] });
  });

  it("a volunteer No-show opens a case; T&S can count the hours (once) or close it with none", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    const actor = await staff();
    const after = new Date(SLOT.getTime() + 61 * MIN);
    const { sessionId } = await book(l.id, t.id, s.id);
    await completeAndReview(l.id, sessionId, { happened: "no_show", tags: [] }, after);
    const queue = await ts.reviewQueue(actor);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ id: sessionId, volunteer: true, learnerSaid: "No-show", learnerReliability: { lateCancels: 0, noShows: 0 } });
    expect((await ts.decideVolunteerCase(actor, sessionId, "count_hours")).toast).toContain("volunteer log");
    expect(await db.volunteerHourEntry.findMany({ where: { sessionId } })).toMatchObject([{ source: "trust_safety", minutes: 60 }]);
    await expect(ts.decideVolunteerCase(actor, sessionId, "count_hours")).rejects.toThrow("already decided");
    expect(await ts.reviewQueue(actor)).toHaveLength(0);
    expect(await db.report.count({ where: { sessionId, status: "new" } })).toBe(0);

    const second = await book(l.id, t.id, s.id, new Date(SLOT.getTime() + DAY));
    await completeAndReview(l.id, second.sessionId, { happened: "cut_short", stars: 1, tags: [] }, new Date(SLOT.getTime() + DAY + 61 * MIN));
    await ts.decideVolunteerCase(actor, second.sessionId, "no_hours");
    expect(await db.volunteerHourEntry.count({ where: { sessionId: second.sessionId } })).toBe(0);
  });

  it("the session log shows Free · volunteer, and flags a learner's late cancellation", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    const { sessionId } = await book(l.id, t.id, s.id);
    await ind.cancelIndependent(l.id, sessionId, null, new Date(SLOT.getTime() - 3 * HOUR));
    const log = await ts.safetySessionLog(await staff());
    expect(log.find((x) => x.id === sessionId)).toMatchObject({ volunteer: true, lateCancelByLearner: true, totalCents: 0 });
    expect((await ts.learnerReliability([l.id], NOW)).get(l.id)).toEqual({ lateCancels: 1, noShows: 0 });
  });

  it("flags a volunteer asking to be paid outside TierUp", async () => {
    const s = await subject();
    const t = await tutor(s.id, { mode: "volunteer" });
    const l = await learner();
    const { sessionId } = await book(l.id, t.id, s.id);
    const { threadId } = await session(sessionId);
    await sendMessage({ id: t.id, roles: ["tutor"], schoolId: null }, threadId, "If you want more sessions you can pay me directly on venmo");
    const report = await db.report.findFirstOrThrow({ where: { threadId, automatic: true } });
    expect(report.path).toBe("independent");
    expect(report.reason).toContain("payment outside TierUp");
    expect(report.reason).toContain("from a volunteer tutor");
  });
});
