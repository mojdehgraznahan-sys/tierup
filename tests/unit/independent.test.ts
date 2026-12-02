import { describe, expect, it } from "vitest";
import { ageOn, dollars, feeConfig, independentAgeProblem, independentSetup, instantFeeCents, isMinor, isPayoutDay, nextPayoutDay, priceFor, rateFor, rateProblem, tutorShareCents } from "@/server/policies/independent";

const fees = feeConfig({} as NodeJS.ProcessEnv);
const NOW = new Date("2026-11-27T12:00:00Z");
const born = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("fee config", () => {
  it("defaults to a 10% platform fee, $1.50 service fee, 1.5% instant payouts and $10–$150 rates", () => {
    expect(fees).toEqual({ platformFeePct: 10, serviceFeeCents: 150, instantPayoutFeePct: 1.5, bookingFeeCents: 100, minRateCents: 1000, maxRateCents: 15000 });
  });
  it("reads overrides from the environment and ignores junk", () => {
    const env = { PLATFORM_FEE_PCT: "12", SERVICE_FEE_CENTS: "200", RATE_MIN_CENTS: "abc" } as unknown as NodeJS.ProcessEnv;
    expect(feeConfig(env)).toMatchObject({ platformFeePct: 12, serviceFeeCents: 200, minRateCents: 1000 });
  });
});

describe("pricing", () => {
  it("60 min at $25: learner pays $26.50, tutor receives $22.50 (screens 2d, 2h)", () => {
    expect(priceFor(2500, 60, fees)).toEqual({ priceCents: 2500, platformFeeCents: 250, serviceFeeCents: 150, totalCents: 2650, tutorCents: 2250 });
  });
  it("bills 30 min at half the hourly rate", () => {
    expect(priceFor(2500, 30, fees)).toMatchObject({ priceCents: 1250, platformFeeCents: 125, totalCents: 1400, tutorCents: 1125 });
  });
  it("rounds odd cents", () => {
    expect(priceFor(1500, 30, { ...fees, platformFeePct: 7.5 })).toMatchObject({ priceCents: 750, platformFeeCents: 56, tutorCents: 694 });
  });
  it("a per-subject rate overrides the base rate", () => {
    expect(rateFor(2500, 3500)).toBe(3500);
    expect(rateFor(2500, null)).toBe(2500);
    expect(rateFor(null, undefined)).toBeNull();
  });
  it("rates are whole dollars within the range", () => {
    expect(rateProblem(2500, fees)).toBeNull();
    expect(rateProblem(2550, fees)).toBe("Use a whole-dollar rate.");
    expect(rateProblem(900, fees)).toBe("Rates are $10–$150 an hour.");
    expect(rateProblem(15100, fees)).toBe("Rates are $10–$150 an hour.");
  });
  it("formats dollars", () => {
    expect(dollars(2500)).toBe("$25");
    expect(dollars(2650)).toBe("$26.50");
  });
});

describe("ages", () => {
  it("counts birthdays exactly", () => {
    expect(ageOn(born("2008-11-27"), NOW)).toBe(18);
    expect(ageOn(born("2008-11-28"), NOW)).toBe(17);
    expect(isMinor(born("2008-11-28"), NOW)).toBe(true);
    expect(isMinor(born("2008-11-27"), NOW)).toBe(false);
    expect(isMinor(null, NOW)).toBe(true);
  });
  it("independent tutors are 16+, learners 13+", () => {
    expect(independentAgeProblem("tutor", born("2010-11-28"), NOW)).toBe("Independent tutors need to be at least 16.");
    expect(independentAgeProblem("tutor", born("2010-11-27"), NOW)).toBeNull();
    expect(independentAgeProblem("learner", born("2014-01-01"), NOW)).toBe("You need to be at least 13 to sign up on your own.");
    expect(independentAgeProblem("learner", born("2030-01-01"), NOW)).toBe("Check your date of birth.");
  });
});

describe("independent setup", () => {
  const profile = { paidOn: true, payDirectOn: true, baseRateCents: 2500, idVerificationStatus: "verified" as const };
  it("is done once the ID check, the rate and the payment instructions are in", () => {
    expect(independentSetup({ profile, hasInstructions: true, minor: false, consentApproved: false }).every((s) => s.done)).toBe(true);
  });
  it("under 18 also needs parent consent", () => {
    const steps = independentSetup({ profile, hasInstructions: true, minor: true, consentApproved: false });
    expect(steps.filter((s) => !s.done).map((s) => s.key)).toEqual(["consent"]);
  });
  it("lists what's missing (Stripe is never a setup step)", () => {
    const steps = independentSetup({ profile: { ...profile, baseRateCents: null, idVerificationStatus: "failed" }, hasInstructions: false, minor: false, consentApproved: true });
    expect(steps.filter((s) => !s.done).map((s) => s.key)).toEqual(["rate", "instructions", "id"]);
  });
});

describe("payout schedule", () => {
  const day = (iso: string) => {
    const d = new Date(`${iso}T00:00:00Z`);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
  };
  it("pays weekly on Fridays", () => {
    expect(isPayoutDay("weekly", day("2026-12-04"))).toBe(true); // Friday
    expect(isPayoutDay("weekly", day("2026-12-03"))).toBe(false);
    expect(nextPayoutDay("weekly", day("2026-11-30"))).toEqual(day("2026-12-04"));
  });
  it("pays every other Friday (even ISO weeks)", () => {
    // Dec 4 2026 is ISO week 49, Dec 11 is week 50.
    expect(isPayoutDay("biweekly", day("2026-12-04"))).toBe(false);
    expect(isPayoutDay("biweekly", day("2026-12-11"))).toBe(true);
    expect(nextPayoutDay("biweekly", day("2026-12-05"))).toEqual(day("2026-12-11"));
  });
  it("pays monthly on the first Friday", () => {
    expect(isPayoutDay("monthly", day("2026-12-04"))).toBe(true);
    expect(isPayoutDay("monthly", day("2026-12-11"))).toBe(false);
    expect(nextPayoutDay("monthly", day("2026-12-05"))).toEqual(day("2027-01-01"));
  });
  it("charges 1.5% for instant payouts", () => {
    expect(instantFeeCents(9000, fees)).toBe(135);
  });
});

describe("tutor share after a partial refund", () => {
  it("shrinks the price and TierUp's fee in proportion", () => {
    expect(tutorShareCents({ priceCents: 2500, platformFeeCents: 250 })).toBe(2250);
    expect(tutorShareCents({ priceCents: 2500, platformFeeCents: 250, refundedCents: 1000 })).toBe(1350);
    expect(tutorShareCents({ priceCents: 2500, platformFeeCents: 250, refundedCents: 2500 })).toBe(0);
  });
});
