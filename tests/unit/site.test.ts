import { afterEach, describe, expect, it } from "vitest";
import { breakdownLines } from "@/components/site/price-breakdown";
import { effectiveFormats } from "@/server/policies/discoverability";
import { crossSchoolEnabled, schoolFormats } from "@/server/policies/rules";
import { feeConfig } from "@/server/policies/independent";

// Public-site handoff: Pricing's worked example, and SCHOOL_ONLINE (the school path is in person only by default).

describe("Pricing example", () => {
  const fees = feeConfig({} as NodeJS.ProcessEnv);

  it("60 minutes at $20/hr", () => {
    expect(breakdownLines(2000, 60, fees)).toEqual({
      heading: "Example: 60 minutes at $20/hr, through TierUp",
      price: "$20.00",
      serviceFee: "$1.50",
      total: "$21.50",
      note: "The tutor receives $18.00 after TierUp's 10% fee, paid out through Stripe.",
      // No booking fee by default for now (decided 2026-12-02).
      direct: {
        heading: "Or pay the tutor's family directly",
        headingAlone: "Example: 60 minutes at $20/hr, paid directly",
        price: "$20.00",
        bookingFee: "$0.00",
        feeCents: 0,
      },
    });
  });

  it("30 minutes is half the hourly rate, with the same service fee", () => {
    const b = breakdownLines(2000, 30, fees);
    expect([b.price, b.serviceFee, b.total]).toEqual(["$10.00", "$1.50", "$11.50"]);
    expect(b.note).toContain("$9.00");
  });

  it("starts at the configured minimum rate", () => {
    expect(fees.minRateCents).toBe(1000);
  });
});

describe("SCHOOL_ONLINE", () => {
  const saved = { online: process.env.SCHOOL_ONLINE, cross: process.env.CROSS_SCHOOL_SESSIONS };
  afterEach(() => {
    process.env.SCHOOL_ONLINE = saved.online;
    process.env.CROSS_SCHOOL_SESSIONS = saved.cross;
  });
  const tutor = { schoolId: "s1", formats: ["in_person", "online"] as ("in_person" | "online")[] };

  it("off (the default): school sessions are in person, and only at the same school", () => {
    delete process.env.SCHOOL_ONLINE;
    process.env.CROSS_SCHOOL_SESSIONS = "true";
    expect(effectiveFormats(tutor, "s1")).toEqual(["in_person"]);
    expect(effectiveFormats({ schoolId: "s1", formats: ["online"] }, "s1")).toEqual(["in_person"]);
    expect(effectiveFormats(tutor, "s2")).toEqual([]);
    expect(crossSchoolEnabled()).toBe(false);
    expect(schoolFormats(["online"])).toEqual(["in_person"]);
  });

  it("on: the tutor's own formats, and cross-school online", () => {
    process.env.SCHOOL_ONLINE = "true";
    process.env.CROSS_SCHOOL_SESSIONS = "true";
    expect(effectiveFormats(tutor, "s1")).toEqual(["in_person", "online"]);
    expect(effectiveFormats(tutor, "s2")).toEqual(["online"]);
    expect(schoolFormats(["online"])).toEqual(["online"]);
  });
});
