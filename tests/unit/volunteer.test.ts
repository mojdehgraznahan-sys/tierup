import { describe, expect, it } from "vitest";
import { attendanceProves, feeConfig, independentSetup, minutesInSlot, quote, stripeReady } from "@/server/policies/independent";

const fees = feeConfig({} as NodeJS.ProcessEnv);
const T = (min: number) => new Date(Date.UTC(2026, 11, 1, 23, 0) + min * 60000);

describe("quote (FEATURE_SPEC §3 rules 1 and 3)", () => {
  const ready = { payoutAccountRef: "acct_1", payoutsEnabled: true };
  it("prices a volunteer session at nothing, whatever rate they kept", () => {
    expect(quote({ mode: "volunteer", baseRateCents: 2500, payoutAccountRef: null, payoutsEnabled: false }, 3000, 60, fees)).toEqual({
      pricingMode: "volunteer", rateCentsAtBooking: null, priceCents: null, serviceFeeCents: null, platformFeeCents: null, totalCents: 0,
    });
  });
  it("prices a paid session from the subject rate, with fees", () => {
    expect(quote({ mode: "paid", baseRateCents: 2000, ...ready }, 3000, 30, fees)).toEqual({
      pricingMode: "paid", rateCentsAtBooking: 3000, priceCents: 1500, serviceFeeCents: 150, platformFeeCents: 150, totalCents: 1650,
    });
  });
  it("refuses paid without a rate or without Stripe ready", () => {
    expect(() => quote({ mode: "paid", baseRateCents: null, ...ready }, null, 60, fees)).toThrow("rate");
    expect(() => quote({ mode: "paid", baseRateCents: 2000, payoutAccountRef: "acct_1", payoutsEnabled: false }, null, 60, fees)).toThrow("Stripe");
    expect(() => quote({ mode: "paid", baseRateCents: 2000, payoutAccountRef: null, payoutsEnabled: true }, null, 60, fees)).toThrow("Stripe");
  });
  it("Stripe ready = an account with payouts enabled", () => {
    expect(stripeReady(ready)).toBe(true);
    expect(stripeReady({ payoutAccountRef: "a", payoutsEnabled: false })).toBe(false);
    expect(stripeReady(null)).toBe(false);
  });
});

describe("setup checklist by mode", () => {
  const base = { baseRateCents: null, payoutsEnabled: false, idVerificationStatus: "verified" as const };
  it("volunteers need only the ID check (and consent under 18)", () => {
    expect(independentSetup({ profile: { ...base, mode: "volunteer" }, minor: true, consentApproved: false }).map((s) => s.key)).toEqual(["id", "consent"]);
  });
  it("paid tutors also need a rate and payouts", () => {
    expect(independentSetup({ profile: { ...base, mode: "paid" }, minor: false, consentApproved: false }).map((s) => s.key)).toEqual(["rate", "payout", "id"]);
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
    expect(attendanceProves(s({ attendance: [full, { userId: "T", joinedAt: T(12), leftAt: T(60) }] }))).toBe(true); // 48 of 60
    expect(attendanceProves(s({ attendance: [full, { userId: "T", joinedAt: T(13), leftAt: T(60) }] }))).toBe(false); // 47 of 60
    expect(attendanceProves(s({ attendance: [full] }))).toBe(false);
  });
  it("library: both checked in", () => {
    expect(attendanceProves(s({ format: "in_person", learnerCheckInAt: T(0), tutorCheckInAt: T(1) }))).toBe(true);
    expect(attendanceProves(s({ format: "in_person", learnerCheckInAt: T(0) }))).toBe(false);
  });
});
