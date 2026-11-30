/** Demo schools show up outside production, or anywhere ALLOW_DEMO_SCHOOLS=true (previews, e2e). */
export function demoSchoolsEnabled(): boolean {
  return process.env.ALLOW_DEMO_SCHOOLS === "true" || process.env.NODE_ENV !== "production";
}

/**
 * School email domains are not required on the school path (product decision, Nov 2026): any
 * email can be an endorsing or class teacher, and any signed-in account can sign up as staff at
 * any listed school (no domain check, no staff waitlist). REQUIRE_SCHOOL_EMAIL=true brings all
 * three checks back.
 */
export function staffDomainsRelaxed(): boolean {
  return process.env.REQUIRE_SCHOOL_EMAIL !== "true";
}
