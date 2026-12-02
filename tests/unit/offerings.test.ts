// The pure offerings rules (FEATURE_SPEC 2026-12-02 §1, §8 rules 1–4): what can be booked, the price of each
// kind of booking, the settings guards, Stripe status, and attendance for auto-confirm.
import { describe, expect, it } from "vitest";
import {
  BookingNotOffered,
  attendanceProves,
  bookableOptions,
  feeConfig,
  independentSetup,
  minutesInSlot,
  offeringsPriceText,
  offeringsProblem,
  priceBooking,
  stripeStatus,
  type Offerings,
} from "@/server/policies/independent";

const fees = feeConfig({} as NodeJS.ProcessEnv);
const T = (min: number) => new Date(Date.UTC(2026, 11, 1, 23, 0) + min * 60000);

const tutor = (o: Partial<Offerings> = {}): Offerings => ({
  volunteerOn: true,
  paidOn: false,
  payDirectOn: true,
  payStripeOn: false,
  baseRateCents: null,
  payoutAccountRef: null,
  payoutsEnabled: false,
  ...o,
});
const allPaid = tutor({ paidOn: true, payStripeOn: true, baseRateCents: 1800, payoutAccountRef: "acct_1", payoutsEnabled: true });
const ctx = { hasInstructions: true, stripeConnect: true };

describe("fee config", () => {
  it("has no booking fee by default for now (decided 2026-12-02); BOOKING_FEE_CENTS turns it on", () => {
    expect(fees.bookingFeeCents).toBe(0);
    expect(feeConfig({ BOOKING_FEE_CENTS: "100" } as unknown as NodeJS.ProcessEnv).bookingFeeCents).toBe(100);
    expect(feeConfig({ BOOKING_FEE_CENTS: "150" } as unknown as NodeJS.ProcessEnv).bookingFeeCents).toBe(150);
  });
});

describe("stripeStatus (derived, FEATURE_SPEC §1)", () => {
  it("is none, pending or ready", () => {
    expect(stripeStatus(tutor())).toBe("none");
    expect(stripeStatus(tutor({ payoutAccountRef: "acct_1" }))).toBe("pending");
    expect(stripeStatus(tutor({ payoutAccountRef: "acct_1", payoutsEnabled: true }))).toBe("ready");
  });
});

describe("bookableOptions", () => {
  it("a new tutor can only be booked for free", () => {
    expect(bookableOptions(tutor(), ctx)).toEqual({ volunteer: true, direct: false, stripe: false });
  });
  it("direct needs paid, direct, a rate and payment instructions", () => {
    const t = tutor({ paidOn: true, baseRateCents: 2000 });
    expect(bookableOptions(t, ctx).direct).toBe(true);
    expect(bookableOptions(t, { ...ctx, hasInstructions: false }).direct).toBe(false);
    expect(bookableOptions({ ...t, payDirectOn: false, payStripeOn: true }, ctx).direct).toBe(false);
  });
  it("Stripe needs Stripe on, ready, and Stripe Connect open; pending never blocks the others", () => {
    expect(bookableOptions(allPaid, ctx)).toEqual({ volunteer: true, direct: true, stripe: true });
    expect(bookableOptions(allPaid, { ...ctx, stripeConnect: false }).stripe).toBe(false);
    const pending = { ...allPaid, payoutsEnabled: false };
    expect(bookableOptions(pending, ctx)).toEqual({ volunteer: true, direct: true, stripe: false });
  });
});

describe("offeringsProblem (§8 rule 4)", () => {
  it("refuses turning off every offering, or every way to get paid", () => {
    expect(offeringsProblem({ volunteerOn: false, paidOn: false, payDirectOn: true, payStripeOn: false, baseRateCents: null })).toBe(
      "Keep at least one on. To stop tutoring for now, pause your profile.",
    );
    expect(offeringsProblem({ volunteerOn: true, paidOn: true, payDirectOn: false, payStripeOn: false, baseRateCents: 2000 }, fees)).toBe(
      "Pick at least one way to get paid.",
    );
  });
  it("needs a valid rate when paid is on", () => {
    expect(offeringsProblem({ volunteerOn: true, paidOn: true, payDirectOn: true, payStripeOn: false, baseRateCents: null }, fees)).toBe("Set an hourly rate for paid sessions.");
    expect(offeringsProblem({ volunteerOn: true, paidOn: true, payDirectOn: true, payStripeOn: false, baseRateCents: 500 }, fees)).toMatch(/Rates are \$10/);
    expect(offeringsProblem({ volunteerOn: false, paidOn: true, payDirectOn: true, payStripeOn: false, baseRateCents: 2000 }, fees)).toBeNull();
    expect(offeringsProblem({ volunteerOn: true, paidOn: false, payDirectOn: true, payStripeOn: false, baseRateCents: null }, fees)).toBeNull();
  });
});

describe("priceBooking (§8 rules 1–3)", () => {
  it("volunteer: nothing to pay", () => {
    expect(priceBooking(allPaid, null, 60, { sessionType: "volunteer" }, ctx, fees)).toEqual({
      sessionType: "volunteer", payMethod: "none", rateCentsAtBooking: null, priceCents: null, serviceFeeCents: null, platformFeeCents: null, bookingFeeCents: null, chargeCents: 0,
    });
  });
  it("direct: the rate goes to the tutor's family; only the booking fee is charged ($1 when on, nothing by default)", () => {
    const withFee = feeConfig({ BOOKING_FEE_CENTS: "100" } as unknown as NodeJS.ProcessEnv);
    expect(priceBooking(allPaid, null, 60, { sessionType: "paid", payMethod: "direct" }, ctx, withFee)).toEqual({
      sessionType: "paid", payMethod: "direct", rateCentsAtBooking: 1800, priceCents: 1800, serviceFeeCents: null, platformFeeCents: null, bookingFeeCents: 100, chargeCents: 100,
    });
    expect(priceBooking(allPaid, null, 60, { sessionType: "paid", payMethod: "direct" }, ctx, fees)).toMatchObject({ bookingFeeCents: 0, chargeCents: 0 });
  });
  it("Stripe: the price + service fee, TierUp's 10%; a per-subject rate wins", () => {
    expect(priceBooking(allPaid, 2000, 30, { sessionType: "paid", payMethod: "stripe" }, ctx, fees)).toEqual({
      sessionType: "paid", payMethod: "stripe", rateCentsAtBooking: 2000, priceCents: 1000, serviceFeeCents: 150, platformFeeCents: 100, bookingFeeCents: null, chargeCents: 1150,
    });
  });
  it("refuses whatever the tutor doesn't offer right now", () => {
    const refused = (t: Offerings, choice: Parameters<typeof priceBooking>[3], c = ctx) => () => priceBooking(t, null, 60, choice, c, fees);
    expect(refused(tutor({ volunteerOn: false, paidOn: true, baseRateCents: 2000 }), { sessionType: "volunteer" })).toThrow(BookingNotOffered);
    expect(refused(allPaid, { sessionType: "paid", payMethod: "direct" }, { ...ctx, hasInstructions: false })).toThrow("can't be paid directly");
    expect(refused({ ...allPaid, payoutsEnabled: false }, { sessionType: "paid", payMethod: "stripe" })).toThrow("through TierUp");
    expect(refused({ ...allPaid, payStripeOn: false }, { sessionType: "paid", payMethod: "stripe" })).toThrow("through TierUp");
    expect(refused(allPaid, { sessionType: "paid", payMethod: "stripe" }, { ...ctx, stripeConnect: false })).toThrow("through TierUp");
  });
});

describe("price text", () => {
  it("is Free, $X/hr or Free or $X/hr", () => {
    expect(offeringsPriceText({ volunteer: true, paid: false, rateCents: null })).toBe("Free");
    expect(offeringsPriceText({ volunteer: false, paid: true, rateCents: 2200 })).toBe("$22/hr");
    expect(offeringsPriceText({ volunteer: true, paid: true, rateCents: 1800 })).toBe("Free or $18/hr");
  });
});

describe("setup checklist by offerings", () => {
  const base = { payDirectOn: true, baseRateCents: null, idVerificationStatus: "verified" as const };
  it("volunteers need only the ID check (and consent under 18)", () => {
    expect(independentSetup({ profile: { ...base, paidOn: false }, hasInstructions: false, minor: true, consentApproved: false }).map((s) => s.key)).toEqual(["id", "consent"]);
  });
  it("paid adds the rate, and direct adds the payment instructions", () => {
    expect(independentSetup({ profile: { ...base, paidOn: true }, hasInstructions: false, minor: false, consentApproved: false }).map((s) => s.key)).toEqual(["rate", "instructions", "id"]);
  });
});

describe("attendance", () => {
  it("counts minutes inside the slot once, even when intervals overlap", () => {
    expect(minutesInSlot([], T(0), T(60))).toBe(0);
    expect(minutesInSlot([{ joinedAt: T(-10), leftAt: T(20) }, { joinedAt: T(10), leftAt: T(30) }, { joinedAt: T(50), leftAt: T(90) }], T(0), T(60))).toBe(40);
    expect(minutesInSlot([{ joinedAt: T(5), leftAt: null }], T(0), T(60))).toBe(55);
  });

  const s = (extra: Partial<Parameters<typeof attendanceProves>[0]>) => ({
    format: "online" as const, startsAt: T(0), durationMin: 60, learnerId: "L", tutorId: "T", learnerCheckInAt: null, tutorCheckInAt: null, attendance: [], ...extra,
  });
  it("online: both in the Meet for at least 80% of the slot", () => {
    const full = { userId: "L", joinedAt: T(0), leftAt: T(60) };
    expect(attendanceProves(s({ attendance: [full, { userId: "T", joinedAt: T(12), leftAt: T(60) }] }))).toBe(true);
    expect(attendanceProves(s({ attendance: [full, { userId: "T", joinedAt: T(13), leftAt: T(60) }] }))).toBe(false);
    expect(attendanceProves(s({ attendance: [full] }))).toBe(false);
  });
  it("library: both checked in", () => {
    expect(attendanceProves(s({ format: "in_person", learnerCheckInAt: T(0), tutorCheckInAt: T(1) }))).toBe(true);
    expect(attendanceProves(s({ format: "in_person", learnerCheckInAt: T(0) }))).toBe(false);
  });
});
