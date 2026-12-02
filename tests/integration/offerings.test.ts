// Offerings on the independent path (FEATURE_SPEC 2026-12-02): volunteer, paid directly between families (with
// TierUp's $1 booking fee), paid through TierUp with Stripe. Every rule in §8, listing, payment instructions,
// the free-session cap, volunteer hours, Meet attendance and the Trust & Safety cases.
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
import { acknowledgeDirect, browseIndependent, clientSecretFor, freeSessionLimit, matchIndependent, startCheckout, syncPayment } from "@/server/services/independent-booking";
import * as ind from "@/server/services/independent-sessions";
import { setupView, updateTutorOfferings } from "@/server/services/independent-setup";
import { completeAndReview } from "@/server/services/lifecycle";
import { handlePaymentsEvent } from "@/server/services/stripe-webhooks";
import { bookedView } from "@/server/services/booking";
import { upcomingForLearner } from "@/server/services/sessions";
import { sendMessage } from "@/server/services/messaging";
import { readPayInstructions, removePayInstructions, savePayInstructions } from "@/server/services/pay-instructions";
import { createRequest, respondToRequest } from "@/server/services/requests";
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
  process.env.STRIPE_CONNECT = "on";
  pay = new FakePaymentsProvider();
  meet = new FakeMeetProvider();
  setPayments(pay);
  setMeetProvider(meet);
  await resetDb();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.INDEPENDENT_PATH;
  process.env.STRIPE_CONNECT = "on";
  setPayments(null);
  setMeetProvider(null);
});
afterAll(() => db.$disconnect());

let n = 0;
type Offer = {
  volunteer?: boolean;
  /** Paid directly (with instructions on file unless `instructions: false`). */
  direct?: boolean;
  /** Paid through TierUp: "ready" (Stripe done) or "pending" (account started, not done). */
  stripe?: "ready" | "pending";
  rate?: number;
  instructions?: boolean;
  id?: "verified" | "pending";
  formats?: ("online" | "in_person")[];
  born?: string;
};

async function tutor(subjectId: string, o: Offer = {}) {
  const i = ++n;
  const paid = !!(o.direct || o.stripe);
  const acct = o.stripe ? await pay.createPayoutAccount({ email: `t${i}@gmail.test`, tutorId: `t${i}` }) : null;
  if (acct && o.stripe === "ready") pay.completeOnboarding(acct);
  const born = o.born ?? "2000-01-01";
  const email = `tutor${i}@gmail.test`;
  const user = await db.user.create({
    data: {
      email, name: `Tia Tutor${i}`, roles: ["tutor"], onboardedAt: NOW, formats: o.formats ?? ["online"],
      birthDate: new Date(`${born}T00:00:00Z`), timeZone: "America/New_York", city: "Fairfax", region: "VA",
      paths: { create: { role: "tutor", path: "independent" } },
      windows: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 18 * 60, endMinute: 22 * 60 })) },
      tutorStatus: { create: {} },
      tutorProfiles: { create: profileCreate("independent") },
      consent: born > "2008-12-01" ? { create: { parentEmail: `parent.${email}`, token: `tc-${email}`, status: "approved" } } : undefined,
      independentTutor: {
        create: {
          volunteerOn: o.volunteer ?? !paid,
          paidOn: paid,
          payDirectOn: paid ? !!o.direct : true,
          payStripeOn: !!o.stripe,
          baseRateCents: paid ? (o.rate ?? 2000) : null,
          payoutAccountRef: acct,
          payoutsEnabled: o.stripe === "ready",
          idVerificationStatus: o.id ?? "verified",
          formats: o.formats ?? ["online"],
        },
      },
      independentSubjects: { create: [{ subjectId }] },
    },
  });
  if (o.direct && o.instructions !== false) {
    await savePayInstructions(born > "2008-12-01" ? { kind: "parent", consentToken: `tc-${email}` } : { kind: "tutor", userId: user.id }, "Venmo @tutor-family");
  }
  return user;
}

async function learner(born = "2000-01-01") {
  const i = ++n;
  const email = `learner${i}@gmail.test`;
  const minor = born > "2008-12-01";
  return db.user.create({
    data: {
      email, name: `Lee Learner${i}`, roles: ["learner"], onboardedAt: NOW, formats: ["online"],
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

type Choice = { sessionType?: "volunteer" | "paid"; payMethod?: "stripe" | "direct"; directAck?: boolean };
const book = (learnerId: string, tutorId: string, subjectId: string, choice: Choice = {}, startsAt = SLOT, now = NOW) =>
  startCheckout(learnerId, { tutorId, subjectId, startsAt: startsAt.toISOString(), durationMin: 60, ...choice }, now);
const session = (id: string) => db.tutoringSession.findUniqueOrThrow({ where: { id } });
const direct: Choice = { sessionType: "paid", payMethod: "direct", directAck: true };
const stripe: Choice = { sessionType: "paid", payMethod: "stripe" };

/** Books a direct session and pays the $1 fee; returns the confirmed session. */
async function bookedDirect(learnerId: string, tutorId: string, subjectId: string, startsAt = SLOT) {
  const { sessionId } = await book(learnerId, tutorId, subjectId, direct, startsAt);
  const s = await session(sessionId);
  pay.pay(s.bookingFeeRef!);
  await syncPayment(sessionId);
  return session(sessionId);
}

async function listed(id: string) {
  const [viaQuery, user] = await Promise.all([
    db.user.count({ where: { id, ...independentListedWhere() } }),
    db.user.findUniqueOrThrow({ where: { id }, include: { paths: true, independentTutor: true, consent: true, tutorStatus: true, tutorProfiles: true } }),
  ]);
  expect(viaQuery === 1).toBe(isIndependentListed(user));
  return viaQuery === 1;
}

// ─── Listing (§5) ────────────────────────────────────────────────────────────

describe("listing", () => {
  it("lists every verified tutor right away; offerings and Stripe never affect it", async () => {
    const s = await subject();
    for (const o of [{}, { direct: true }, { stripe: "pending" as const }, { stripe: "ready" as const, direct: true, volunteer: true }, { direct: true, instructions: false }]) {
      expect(await listed((await tutor(s.id, o)).id)).toBe(true);
    }
  });

  it("still needs the ID check, a complete profile and no pause", async () => {
    const s = await subject();
    expect(await listed((await tutor(s.id, { id: "pending" })).id)).toBe(false);
    const t = await tutor(s.id);
    await db.tutorProfile.updateMany({ where: { userId: t.id }, data: { completeness: 80 } });
    expect(await listed(t.id)).toBe(false);
    const p = await tutor(s.id);
    await db.tutorStatus.update({ where: { tutorId: p.id }, data: { pausedIndependent: true } });
    expect(await listed(p.id)).toBe(false);
  });

  it("browse shows Free, $X/hr or Free or $X/hr; the filters; unbookable tutors are left out", async () => {
    const s = await subject();
    const rosa = await tutor(s.id); // volunteer only
    const arun = await tutor(s.id, { volunteer: true, direct: true, stripe: "ready", rate: 1800 });
    const theo = await tutor(s.id, { direct: true, rate: 2200 }); // paid only
    const waiting = await tutor(s.id, { stripe: "pending", rate: 2500 }); // paid only, Stripe pending: nothing bookable
    const l = await learner();
    const cards = await browseIndependent(l.id, { subjectId: s.id }, NOW);
    const text = Object.fromEntries(cards.map((c) => [c.id, c.priceText]));
    expect(text).toEqual({ [rosa.id]: "Free", [arun.id]: "Free or $18/hr", [theo.id]: "$22/hr" });
    expect(cards.map((c) => c.id)).not.toContain(waiting.id);
    // Free only: tutors who volunteer. A max price: volunteers, plus paid tutors at or below it.
    expect((await browseIndependent(l.id, { subjectId: s.id, maxCents: 0 }, NOW)).map((c) => c.id).sort()).toEqual([rosa.id, arun.id].sort());
    expect((await browseIndependent(l.id, { subjectId: s.id, maxCents: 2000 }, NOW)).map((c) => c.id).sort()).toEqual([rosa.id, arun.id].sort());
    expect((await browseIndependent(l.id, { subjectId: s.id, maxCents: 2500 }, NOW)).map((c) => c.id)).toContain(theo.id);
    const matches = await matchIndependent(l.id, s.id, 5, NOW);
    expect(matches.find((m) => m.id === rosa.id)!.reasons).toContain("Volunteer, so it’s free");
    expect(matches.find((m) => m.id === theo.id)!.reasons).toContain("$22/hr");
  });

  it("Stripe going from ready to restricted only stops the Stripe option; the tutor stays listed and bookable", async () => {
    const s = await subject();
    const t = await tutor(s.id, { volunteer: true, stripe: "ready" });
    const acct = (await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).payoutAccountRef!;
    pay.accounts.get(acct)!.payoutsEnabled = false;
    await handlePaymentsEvent({ id: "evt_off", type: "account.updated", accountId: acct });
    expect(await listed(t.id)).toBe(true);
    const l = await learner();
    await expect(book(l.id, t.id, s.id, stripe)).rejects.toThrow("can't be paid through TierUp");
    await expect(book(l.id, t.id, s.id)).resolves.toMatchObject({ volunteer: true });
  });
});

// ─── Rule 2: what each booking charges ──────────────────────────────────────

describe("rule 2: charges per type", () => {
  it("volunteer: confirmed and free, no charge, the Meet at booking", async () => {
    const s = await subject();
    const t = await tutor(s.id, { volunteer: true, direct: true });
    const l = await learner();
    const charge = vi.spyOn(pay, "createCharge");
    const r = await book(l.id, t.id, s.id);
    expect(charge).not.toHaveBeenCalled();
    expect(await session(r.sessionId)).toMatchObject({
      status: "confirmed", sessionType: "volunteer", payMethod: "none", paymentStatus: "none", bookingFeeStatus: "none", priceCents: null, bookingFeeCents: null,
    });
    expect(meet.created).toHaveLength(1);
  });

  it("direct: exactly one $1 charge on TierUp's account and the acknowledgement; confirmed with its Meet once the fee is paid", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true, rate: 1800 });
    const l = await learner();
    const charge = vi.spyOn(pay, "createCharge");
    const r = await book(l.id, t.id, s.id, direct);
    expect(r).toMatchObject({ direct: true, parentPays: false });
    expect(charge).toHaveBeenCalledTimes(1);
    expect(charge.mock.calls[0]![0].amountCents).toBe(100);
    let row = await session(r.sessionId);
    expect(row).toMatchObject({
      status: "requested", sessionType: "paid", payMethod: "direct", paymentStatus: "none", paymentRef: null,
      priceCents: 1800, serviceFeeCents: null, platformFeeCents: null, bookingFeeCents: 100, bookingFeeStatus: "pending", directAckBy: "learner",
    });
    expect(row.directAckAt).not.toBeNull();
    expect(meet.created).toHaveLength(0);
    pay.pay(row.bookingFeeRef!);
    expect(await handlePaymentsEvent({ id: "evt_fee", type: "payment.updated", paymentId: row.bookingFeeRef! })).toBe("handled");
    row = await session(r.sessionId);
    expect(row).toMatchObject({ status: "confirmed", bookingFeeStatus: "paid", paymentStatus: "none" });
    expect(meet.created).toHaveLength(1);
    // The payout job never pays out a direct session's price.
    expect(row.transferRef).toBeNull();
  });

  it("direct: an 18+ learner must tick the acknowledgement (refused on the server)", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner();
    await expect(book(l.id, t.id, s.id, { ...direct, directAck: false })).rejects.toThrow("understand this payment is between your families");
  });

  it("direct, under 18: the parent acknowledges and pays the fee at /pay; the fee can't be paid before the acknowledgement", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner("2011-05-05");
    const r = await book(l.id, t.id, s.id, { sessionType: "paid", payMethod: "direct" });
    expect(r.parentPays).toBe(true);
    const row = await session(r.sessionId);
    expect(row.directAckAt).toBeNull();
    expect(sent.find((e) => e.to === `parent.${l.email}`)!.text).toMatch(/pay .*family directly/i);
    expect(await clientSecretFor({ payToken: row.payToken! })).toBeNull();
    expect(await acknowledgeDirect(row.payToken!)).toEqual({ acknowledged: true, confirmed: false });
    expect(await clientSecretFor({ payToken: row.payToken! })).toBeTruthy();
    expect((await session(r.sessionId)).directAckBy).toBe("parent");
  });

  it("Stripe: one charge for the price + service fee; the Meet only after payment", async () => {
    const s = await subject();
    const t = await tutor(s.id, { stripe: "ready", rate: 2500 });
    const l = await learner();
    const r = await book(l.id, t.id, s.id, stripe);
    const row = await session(r.sessionId);
    expect(row).toMatchObject({ status: "requested", sessionType: "paid", payMethod: "stripe", paymentStatus: "pending", priceCents: 2500, serviceFeeCents: 150, platformFeeCents: 250, bookingFeeCents: null });
    expect(pay.charges.get(row.paymentRef!)!.amountCents).toBe(2650);
    expect(meet.created).toHaveLength(0);
    pay.pay(row.paymentRef!);
    await syncPayment(row.id);
    expect(meet.created).toHaveLength(1);
  });
});

// ─── Rule 3: refuse what isn't offered ──────────────────────────────────────

describe("rule 3: only what the tutor offers right now", () => {
  it("refuses Stripe when it's pending, off, or Stripe Connect is closed", async () => {
    const s = await subject();
    const l = await learner();
    const pending = await tutor(s.id, { volunteer: true, stripe: "pending" });
    await expect(book(l.id, pending.id, s.id, stripe)).rejects.toThrow("through TierUp");
    const off = await tutor(s.id, { direct: true });
    await expect(book(l.id, off.id, s.id, stripe)).rejects.toThrow("through TierUp");
    const ready = await tutor(s.id, { stripe: "ready" });
    process.env.STRIPE_CONNECT = "";
    await expect(book(l.id, ready.id, s.id, stripe)).rejects.toThrow("through TierUp");
  });

  it("refuses direct when it's off, with no instructions, or after Trust & Safety removed them", async () => {
    const s = await subject();
    const l = await learner();
    const off = await tutor(s.id, { stripe: "ready" });
    await expect(book(l.id, off.id, s.id, direct)).rejects.toThrow("can't be paid directly");
    const none = await tutor(s.id, { direct: true, instructions: false });
    await expect(book(l.id, none.id, s.id, direct)).rejects.toThrow("can't be paid directly");
    const removed = await tutor(s.id, { direct: true });
    await removePayInstructions({ id: "ts", roles: ["trust_safety"] }, removed.id);
    await expect(book(l.id, removed.id, s.id, direct)).rejects.toThrow("can't be paid directly");
  });

  it("refuses free when volunteering is off", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner();
    await expect(book(l.id, t.id, s.id, { sessionType: "volunteer" })).rejects.toThrow("isn't taking free sessions");
  });
});

// ─── Rules 1 and 4: settings ────────────────────────────────────────────────

describe("rules 1 and 4: offering settings", () => {
  it("refuses turning off the last offering, or the last way to get paid; the database backs it up", async () => {
    const s = await subject();
    const t = await tutor(s.id);
    await expect(updateTutorOfferings(t.id, { volunteerOn: false })).rejects.toThrow("Keep at least one on");
    await updateTutorOfferings(t.id, { paidOn: true, rateCents: 2000 });
    await expect(updateTutorOfferings(t.id, { payDirectOn: false })).rejects.toThrow("Pick at least one way to get paid");
    await expect(db.independentTutorProfile.update({ where: { tutorId: t.id }, data: { volunteerOn: false, paidOn: false } })).rejects.toThrow();
    await expect(db.independentTutorProfile.update({ where: { tutorId: t.id }, data: { payDirectOn: false, payStripeOn: false } })).rejects.toThrow();
  });

  it("a booked session keeps its type and price when the offerings change (new bookings only)", async () => {
    const s = await subject();
    const t = await tutor(s.id, { volunteer: true, direct: true, rate: 1800 });
    const l = await learner();
    const paid = await bookedDirect(l.id, t.id, s.id);
    const free = await book(l.id, t.id, s.id, {}, new Date(SLOT.getTime() + DAY));
    const before = [await session(paid.id), await session(free.sessionId)];
    await updateTutorOfferings(t.id, { paidOn: false });
    await updateTutorOfferings(t.id, { paidOn: true, rateCents: 3000 });
    await updateTutorOfferings(t.id, { volunteerOn: false });
    expect([await session(paid.id), await session(free.sessionId)]).toEqual(before);
    const l2 = await learner();
    const next = await bookedDirect(l2.id, t.id, s.id, new Date(SLOT.getTime() + 2 * DAY));
    expect(next.priceCents).toBe(3000);
  });

  it("setup reports the offerings and a derived Stripe status", async () => {
    const s = await subject();
    const t = await tutor(s.id, { volunteer: true, stripe: "pending" });
    expect(await setupView(t.id)).toMatchObject({ offerings: { volunteerOn: true, paidOn: true, payStripeOn: true }, stripeStatus: "pending", stripeConnect: true });
  });
});

// ─── Rule 5: payment instructions ───────────────────────────────────────────

describe("rule 5: who sees the payment instructions", () => {
  it("only the payer of a confirmed direct booking (the parent, for a minor), the tutor's side and T&S; every read is logged", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true, born: "2009-03-03" }); // under 18: the parent entered them
    const minor = await learner("2011-05-05");
    const r = await book(minor.id, t.id, s.id, { sessionType: "paid", payMethod: "direct" });
    const row = await session(r.sessionId);
    // Not before the booking is confirmed.
    await expect(readPayInstructions({ kind: "learner_parent", payToken: row.payToken! }, t.id)).rejects.toThrow("can't see");
    await acknowledgeDirect(row.payToken!);
    sent.length = 0;
    pay.pay(row.bookingFeeRef!);
    await syncPayment(row.id);
    expect(await readPayInstructions({ kind: "learner_parent", payToken: row.payToken! }, t.id)).toEqual({ text: "Venmo @tutor-family", removed: false });
    // The parent's email has them; the minor learner's doesn't.
    expect(sent.find((e) => e.to === `parent.${minor.email}`)!.text).toContain("Venmo @tutor-family");
    expect(sent.find((e) => e.to === minor.email)!.text).not.toContain("Venmo");
    // The minor learner can never read them; another learner can't either.
    await expect(readPayInstructions({ kind: "learner", userId: minor.id, sessionId: row.id }, t.id)).rejects.toThrow("can't see");
    const other = await learner();
    await expect(readPayInstructions({ kind: "learner", userId: other.id, sessionId: row.id }, t.id)).rejects.toThrow("can't see");
    // The tutor's parent and T&S can; the under-18 tutor can't edit or read them as "tutor".
    expect((await readPayInstructions({ kind: "tutor_parent", consentToken: `tc-${t.email}` }, t.id)).text).toBe("Venmo @tutor-family");
    expect((await readPayInstructions({ kind: "trust_safety", actor: { id: "ts", roles: ["trust_safety"] } }, t.id)).text).toBe("Venmo @tutor-family");
    await expect(readPayInstructions({ kind: "tutor", userId: t.id }, t.id)).rejects.toThrow("can't see");
    await expect(savePayInstructions({ kind: "tutor", userId: t.id }, "Venmo @me")).rejects.toThrow("Your parent or guardian adds these");
    const log = await db.payInstructionsRead.findMany({ where: { tutorId: t.id }, orderBy: { at: "asc" } });
    expect(log.map((x) => x.reader)).toEqual(["email", "learner_parent", "tutor_parent", "trust_safety"]);
  });

  it("an 18+ learner sees them on their confirmed direct booking, and they're stored encrypted", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner();
    const row = await bookedDirect(l.id, t.id, s.id);
    expect((await readPayInstructions({ kind: "learner", userId: l.id, sessionId: row.id }, t.id)).text).toBe("Venmo @tutor-family");
    expect(sent.find((e) => e.to === l.email)!.text).toContain("Venmo @tutor-family");
    const stored = await db.directPayInstructions.findUniqueOrThrow({ where: { tutorId: t.id } });
    expect(stored.ciphertext).not.toContain("Venmo");
  });
});

// ─── Rule 6: the $1 fee refunds ─────────────────────────────────────────────

describe("rule 6: refunding the $1 booking fee", () => {
  it("refunds it when cancelled 24 h or more ahead, not later", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner();
    const early = await bookedDirect(l.id, t.id, s.id, new Date(SLOT.getTime() + 2 * DAY));
    const r1 = await ind.cancelIndependent(l.id, early.id, null, NOW);
    expect(r1.toast).toContain("booking fee is being refunded");
    expect(await session(early.id)).toMatchObject({ status: "cancelled", bookingFeeStatus: "refunded" });
    expect(pay.charges.get(early.bookingFeeRef!)!.refundedCents).toBe(100);

    const late = await bookedDirect(l.id, t.id, s.id, new Date(SLOT.getTime() + 3 * DAY));
    const r2 = await ind.cancelIndependent(l.id, late.id, null, new Date(SLOT.getTime() + 3 * DAY - 2 * HOUR));
    expect(r2.toast).toContain("doesn't refund");
    expect((await session(late.id)).bookingFeeStatus).toBe("paid");
  });

  it("a direct no-show opens a T&S case; confirming it refunds the fee; closing doesn't", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner();
    const actor = await db.user.create({ data: { email: "ts@tierup.test", roles: ["trust_safety"], onboardedAt: NOW } });
    const row = await bookedDirect(l.id, t.id, s.id);
    await completeAndReview(l.id, row.id, { happened: "no_show", tags: [] }, new Date(SLOT.getTime() + 61 * MIN));
    expect(await db.report.count({ where: { sessionId: row.id, path: "independent" } })).toBe(1);
    const queue = await ts.reviewQueue(actor);
    expect(queue[0]).toMatchObject({ id: row.id, direct: { priceCents: 2000, feeCents: 100, feeRefundable: true } });
    expect((await ts.decideDirectCase(actor, row.id, "confirm_no_show")).toast).toContain("refunded");
    expect((await session(row.id)).bookingFeeStatus).toBe("refunded");
    await expect(ts.decideDirectCase(actor, row.id, "close")).rejects.toThrow("already decided");

    const second = await bookedDirect(l.id, t.id, s.id, new Date(SLOT.getTime() + DAY));
    await completeAndReview(l.id, second.id, { happened: "cut_short", stars: 2, tags: [] }, new Date(SLOT.getTime() + DAY + 61 * MIN));
    await ts.decideDirectCase(actor, second.id, "close");
    expect((await session(second.id)).bookingFeeStatus).toBe("paid");
  });

  it('"It happened" on a direct session marks it done, with no money moving', async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner();
    const row = await bookedDirect(l.id, t.id, s.id);
    const r = await completeAndReview(l.id, row.id, { happened: "yes", stars: 5, tags: [] }, new Date(SLOT.getTime() + 61 * MIN));
    expect(r.toast).toContain("between your families");
    expect(await session(row.id)).toMatchObject({ status: "completed", confirmation: "happened", paymentStatus: "none", bookingFeeStatus: "paid" });
  });
});

// ─── Rule 7: volunteer hours ────────────────────────────────────────────────

describe("rule 7: volunteer hours", () => {
  const entries = (sessionId: string) => db.volunteerHourEntry.findMany({ where: { sessionId } });

  it('"It happened" adds the booked minutes once; the auto-confirm job adds nothing more', async () => {
    const s = await subject();
    const t = await tutor(s.id);
    const l = await learner();
    const { sessionId } = await book(l.id, t.id, s.id);
    const r = await completeAndReview(l.id, sessionId, { happened: "yes", stars: 5, tags: [] }, new Date(SLOT.getTime() + 61 * MIN));
    expect(r.toast).toContain("volunteer log");
    expect(await entries(sessionId)).toMatchObject([{ tutorId: t.id, minutes: 60, source: "learner_confirmed" }]);
    expect(sent.find((e) => e.to === t.email && e.subject.includes("volunteer log"))!.subject).toBe("1h added to your volunteer log");
    await ind.autoConfirm(new Date(SLOT.getTime() + 60 * MIN + 49 * HOUR));
    expect(await entries(sessionId)).toHaveLength(1);
    expect(await db.$transaction((tx) => ind.addVolunteerHours(tx, { id: sessionId, tutorId: t.id, durationMin: 60 }, "trust_safety", NOW))).toBe(false);
  });

  it("auto-confirms free and direct sessions after 48 h only when attendance shows both were there (hours only for free)", async () => {
    const s = await subject();
    const t = await tutor(s.id, { volunteer: true, direct: true });
    const l = await learner();
    const free = await book(l.id, t.id, s.id);
    const paid = await bookedDirect(l.id, t.id, s.id, new Date(SLOT.getTime() + DAY));
    const thin = await learner();
    const unproven = await book(thin.id, t.id, s.id, {}, new Date(SLOT.getTime() + 2 * DAY));
    const full = (sessionId: string, at: Date) => [
      { sessionId, userId: l.id, joinedAt: at, leftAt: new Date(at.getTime() + 60 * MIN) },
      { sessionId, userId: t.id, joinedAt: at, leftAt: new Date(at.getTime() + 60 * MIN) },
    ];
    await db.meetAttendance.createMany({ data: [...full(free.sessionId, SLOT), ...full(paid.id, new Date(SLOT.getTime() + DAY))] });
    await db.meetAttendance.create({ data: { sessionId: unproven.sessionId, userId: t.id, joinedAt: new Date(SLOT.getTime() + 2 * DAY), leftAt: new Date(SLOT.getTime() + 2 * DAY + 60 * MIN) } });
    const r = await ind.autoConfirm(new Date(SLOT.getTime() + 2 * DAY + 60 * MIN + 48 * HOUR + MIN));
    expect(r).toMatchObject({ volunteerConfirmed: 1, directConfirmed: 1 });
    expect(await entries(free.sessionId)).toMatchObject([{ source: "auto_attendance" }]);
    expect(await entries(paid.id)).toHaveLength(0);
    expect((await session(unproven.sessionId)).status).toBe("confirmed");
  });

  it("a volunteer no-show adds no hours; T&S can count the hours once, or close with none", async () => {
    const s = await subject();
    const t = await tutor(s.id);
    const l = await learner();
    const actor = await db.user.create({ data: { email: "ts@tierup.test", roles: ["trust_safety"], onboardedAt: NOW } });
    const { sessionId } = await book(l.id, t.id, s.id);
    await completeAndReview(l.id, sessionId, { happened: "no_show", tags: [] }, new Date(SLOT.getTime() + 61 * MIN));
    expect(await entries(sessionId)).toHaveLength(0);
    expect((await ts.reviewQueue(actor))[0]).toMatchObject({ id: sessionId, volunteer: true });
    await ts.decideVolunteerCase(actor, sessionId, "count_hours");
    expect(await entries(sessionId)).toMatchObject([{ source: "trust_safety" }]);
    await expect(ts.decideVolunteerCase(actor, sessionId, "no_hours")).rejects.toThrow("already decided");
  });
});

// ─── The free-session cap and requests ──────────────────────────────────────

describe("one free session at a time", () => {
  it("refuses a second upcoming free session, even with another tutor; paid bookings are fine", async () => {
    const s = await subject();
    const v1 = await tutor(s.id);
    const v2 = await tutor(s.id, { volunteer: true, direct: true });
    const l = await learner();
    const first = await book(l.id, v1.id, s.id);
    expect(await freeSessionLimit(l.id, NOW)).toMatchObject({ threadId: (await session(first.sessionId)).threadId });
    await expect(book(l.id, v2.id, s.id, {}, new Date(SLOT.getTime() + DAY))).rejects.toThrow(/You already have a free session booked/);
    await expect(book(l.id, v2.id, s.id, direct, new Date(SLOT.getTime() + DAY))).resolves.toMatchObject({ direct: true });
  });

  it("lets only one of two simultaneous free bookings through", async () => {
    const s = await subject();
    const v1 = await tutor(s.id);
    const v2 = await tutor(s.id);
    const l = await learner();
    const results = await Promise.allSettled([book(l.id, v1.id, s.id), book(l.id, v2.id, s.id, {}, new Date(SLOT.getTime() + DAY))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});

describe("requests: Free / Paid / Either", () => {
  it("reach only tutors offering that type, and replying to a type you don't offer is refused", async () => {
    const s = await subject();
    const vol = await tutor(s.id);
    const paidOnly = await tutor(s.id, { direct: true });
    const l = await learner();
    sent.length = 0;
    const free = await createRequest(l.id, { subjectId: s.id, description: "Help with verbs", path: "independent", wants: "free" });
    expect(sent.map((e) => e.to)).toEqual([vol.email]);
    await expect(respondToRequest(paidOnly.id, free.request.id, "I can help")).rejects.toThrow("Turn on volunteer sessions to accept free requests.");
    await expect(respondToRequest(vol.id, free.request.id, "I can help")).resolves.toBeTruthy();
  });
});

// ─── Views, attendance, T&S, chat ───────────────────────────────────────────

describe("views", () => {
  it("rows and the booked page show free, pay directly, or paid", async () => {
    const s = await subject();
    const t = await tutor(s.id, { volunteer: true, direct: true, rate: 1800 });
    const l = await learner();
    await book(l.id, t.id, s.id);
    const d = await bookedDirect(l.id, t.id, s.id, new Date(SLOT.getTime() + DAY));
    const rows = await upcomingForLearner(l.id, "independent");
    expect(rows.map((r) => r.priceText)).toEqual(["free (volunteer)", "pay directly $18"]);
    expect(await bookedView(l.id, d.id)).toMatchObject({ direct: { priceCents: 1800, feeCents: 100, feePaid: true, parentPays: false }, paid: null, volunteer: false });
  });
});

describe("Meet attendance sync", () => {
  it("reads who was in the Meet once the call is over, matched by Google account", async () => {
    const s = await subject();
    const t = await tutor(s.id);
    const l = await learner();
    await linkGmail(t.id);
    await linkGmail(l.id);
    const { sessionId } = await book(l.id, t.id, s.id);
    const row = await session(sessionId);
    const end = SLOT.getTime() + 60 * MIN;
    meet.attendance.set(row.meetSpaceName!, [
      { googleUserId: `g-${l.id}`, displayName: "Lee", joinedAt: SLOT, leftAt: new Date(end) },
      { googleUserId: `g-${t.id}`, displayName: "Tia", joinedAt: SLOT, leftAt: new Date(end) },
      { googleUserId: "g-someone-else", displayName: "Guest", joinedAt: SLOT, leftAt: new Date(end) },
    ]);
    expect(await ind.syncMeetAttendance(new Date(end + 5 * MIN))).toEqual({ synced: 0 });
    expect(await ind.syncMeetAttendance(new Date(end + 20 * MIN))).toEqual({ synced: 1 });
    expect((await db.meetAttendance.findMany({ where: { sessionId } })).map((a) => a.userId).sort()).toEqual([l.id, t.id].sort());
  });
});

describe("Trust & Safety", () => {
  it("ID checks show what each tutor offers and their optional Stripe status", async () => {
    const s = await subject();
    const actor = await db.user.create({ data: { email: "ts@tierup.test", roles: ["trust_safety"], onboardedAt: NOW } });
    const rosa = await tutor(s.id);
    const sam = await tutor(s.id, { volunteer: true, direct: true });
    const arun = await tutor(s.id, { direct: true, stripe: "pending" });
    const rows = await ts.idChecks(actor, NOW);
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(row(rosa.id)).toMatchObject({ offers: "Volunteer", stripe: "not_used", listed: true });
    expect(row(sam.id)).toMatchObject({ offers: "Volunteer + paid (direct)", stripe: "not_used", listed: true });
    expect(row(arun.id)).toMatchObject({ offers: "Paid (direct + Stripe)", stripe: "setting_up", listed: true });
  });

  it("the session log shows Free · volunteer and Direct $X · $1 fee", async () => {
    const s = await subject();
    const actor = await db.user.create({ data: { email: "ts@tierup.test", roles: ["trust_safety"], onboardedAt: NOW } });
    const t = await tutor(s.id, { volunteer: true, direct: true, rate: 1800 });
    const l = await learner();
    const free = await book(l.id, t.id, s.id);
    const d = await bookedDirect(l.id, t.id, s.id, new Date(SLOT.getTime() + DAY));
    const log = await ts.safetySessionLog(actor);
    expect(log.find((x) => x.id === free.sessionId)).toMatchObject({ volunteer: true, direct: null });
    expect(log.find((x) => x.id === d.id)).toMatchObject({ volunteer: false, direct: { priceCents: 1800, feeCents: 100, feeStatus: "paid" } });
  });

  it("flags payment talk in chat and creates a report", async () => {
    const s = await subject();
    const t = await tutor(s.id);
    const l = await learner();
    const { sessionId } = await book(l.id, t.id, s.id);
    const { threadId } = await session(sessionId);
    await sendMessage({ id: t.id, roles: ["tutor"], schoolId: null }, threadId, "You can pay me directly on venmo");
    const report = await db.report.findFirstOrThrow({ where: { threadId, automatic: true } });
    expect(report.reason).toContain("Payment details shared in chat");
  });
});

// ─── Tutor side (M2) ────────────────────────────────────────────────────────

describe("tutor side", () => {
  it("emails the tutor when Stripe is approved", async () => {
    const s = await subject();
    const t = await tutor(s.id, { volunteer: true, stripe: "pending" });
    const acct = (await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).payoutAccountRef!;
    pay.completeOnboarding(acct);
    sent.length = 0;
    await handlePaymentsEvent({ id: "evt_ready", type: "account.updated", accountId: acct });
    expect(sent.map((e) => [e.to, e.subject])).toEqual([[t.email, "Stripe approved: learners can pay you through TierUp"]]);
  });

  it("asks an under-18 tutor's parent for payment instructions when direct payment is turned on", async () => {
    const s = await subject();
    const t = await tutor(s.id, { born: "2009-03-03" });
    sent.length = 0;
    await updateTutorOfferings(t.id, { paidOn: true, rateCents: 2000 });
    expect(sent.map((e) => e.to)).toEqual([`parent.${t.email}`]);
    expect(sent[0]!.text).toContain(`/consent/tc-${t.email}`);
    expect((await setupView(t.id)).steps.find((x) => x.key === "instructions")).toMatchObject({ done: false });
    // Once the parent saves them, direct bookings open.
    await savePayInstructions({ kind: "parent", consentToken: `tc-${t.email}` }, "Zelle to the Lee family");
    const l = await learner();
    await expect(book(l.id, t.id, s.id, direct)).resolves.toMatchObject({ direct: true });
  });

  it("refuses turning on Stripe while Stripe Connect is closed", async () => {
    const s = await subject();
    const t = await tutor(s.id);
    process.env.STRIPE_CONNECT = "";
    await expect(updateTutorOfferings(t.id, { paidOn: true, rateCents: 2000, payStripeOn: true })).rejects.toThrow("isn't open yet");
  });
});

describe("Trust & Safety tools for direct payment (M4)", () => {
  it("a payment-in-chat report can refund the $1 fee and remove the tutor's payment instructions", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner();
    const actor = await db.user.create({ data: { email: "ts@tierup.test", roles: ["trust_safety"], onboardedAt: NOW } });
    const row = await bookedDirect(l.id, t.id, s.id);
    await sendMessage({ id: t.id, roles: ["tutor"], schoolId: null }, row.threadId, "skip the booking fee, venmo me $tutorfam");
    const reports = await ts.safetyReports(actor);
    const r = reports.find((x) => x.threadId === row.threadId)!;
    expect(r).toMatchObject({ feeRefundable: row.id, against: { hasInstructions: true } });
    expect(r.reason).toContain("Payment details shared in chat");
    // The learner never saw the cashtag.
    expect((await db.message.findFirstOrThrow({ where: { threadId: row.threadId } })).body).toContain("[removed]");
    await ts.refundFeeFromSafety(actor, row.id);
    expect((await session(row.id)).bookingFeeStatus).toBe("refunded");
    await ts.removeInstructionsFromSafety(actor, r.id);
    expect(await db.directPayInstructions.findUniqueOrThrow({ where: { tutorId: t.id } })).toMatchObject({ removedAt: expect.any(Date) });
    const l2 = await learner();
    await expect(book(l2.id, t.id, s.id, direct, new Date(SLOT.getTime() + DAY))).rejects.toThrow("can't be paid directly");
  });
});

// ─── No booking fee (the default for now, decided 2026-12-02) ───────────────

describe("direct payment with no booking fee", () => {
  beforeEach(() => {
    process.env.BOOKING_FEE_CENTS = "0";
  });
  afterEach(() => {
    process.env.BOOKING_FEE_CENTS = "100";
  });

  it("an 18+ learner's direct booking is confirmed at once, with no charge, and the instructions emailed", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true, rate: 1800 });
    const l = await learner();
    const charge = vi.spyOn(pay, "createCharge");
    await expect(book(l.id, t.id, s.id, { ...direct, directAck: false })).rejects.toThrow("understand this payment is between your families");
    const r = await book(l.id, t.id, s.id, direct);
    expect(r).toMatchObject({ direct: true, confirmed: true });
    expect(charge).not.toHaveBeenCalled();
    expect(await session(r.sessionId)).toMatchObject({
      status: "confirmed", payMethod: "direct", bookingFeeCents: 0, bookingFeeStatus: "none", bookingFeeRef: null, paymentStatus: "none", holdExpiresAt: null,
    });
    expect(meet.created).toHaveLength(1);
    const email = sent.find((e) => e.to === l.email)!;
    expect(email.text).toContain("Venmo @tutor-family");
    expect(email.text).not.toMatch(/booking fee/);
    expect((await readPayInstructions({ kind: "learner", userId: l.id, sessionId: r.sessionId }, t.id)).text).toBe("Venmo @tutor-family");
    // Cancelling: no fee to refund.
    const c = await ind.cancelIndependent(l.id, r.sessionId, null, NOW);
    expect(c.toast).toBe("Session cancelled. Late cancellations count against your reliability."); // 11 h ahead: late, and no fee to mention
  });

  it("under 18, the parent approves from their link, which confirms the booking (no payment step)", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner("2011-05-05");
    const charge = vi.spyOn(pay, "createCharge");
    const r = await book(l.id, t.id, s.id, { sessionType: "paid", payMethod: "direct" });
    expect(r).toMatchObject({ parentPays: true, confirmed: false });
    expect(charge).not.toHaveBeenCalled();
    const row = await session(r.sessionId);
    expect(row).toMatchObject({ status: "requested", bookingFeeStatus: "none" });
    const parentEmail = sent.find((e) => e.to === `parent.${l.email}`)!;
    expect(parentEmail.text).toContain("Review and approve");
    expect(parentEmail.text).not.toMatch(/booking fee/);
    expect(await clientSecretFor({ payToken: row.payToken! })).toBeNull();
    expect(await acknowledgeDirect(row.payToken!)).toEqual({ acknowledged: true, confirmed: true });
    expect(await session(r.sessionId)).toMatchObject({ status: "confirmed", directAckBy: "parent", holdExpiresAt: null });
    expect((await readPayInstructions({ kind: "learner_parent", payToken: row.payToken! }, t.id)).text).toBe("Venmo @tutor-family");
  });

  it("releases an under-18 booking the parent never approved", async () => {
    const s = await subject();
    const t = await tutor(s.id, { direct: true });
    const l = await learner("2011-05-05");
    const r = await book(l.id, t.id, s.id, { sessionType: "paid", payMethod: "direct" });
    const { holdExpiresAt } = await session(r.sessionId);
    const { expireCheckouts } = await import("@/server/services/independent-booking");
    expect(await expireCheckouts(new Date(holdExpiresAt!.getTime() + MIN))).toEqual({ released: 1 });
    expect((await session(r.sessionId)).status).toBe("cancelled");
  });
});
