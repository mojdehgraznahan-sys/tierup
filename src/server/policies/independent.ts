// Pure rules for the independent (paid) path, shared by services, the UI and tests.
// Money is always integer USD cents.

/** Fee settings, from the environment so they're never scattered as constants. */
export type FeeConfig = {
  /** TierUp's cut of the tutor's price, in percent. */
  platformFeePct: number;
  /** Flat fee the learner pays on top of the price. */
  serviceFeeCents: number;
  /** Charged on instant (debit card) payouts, in percent. */
  instantPayoutFeePct: number;
  minRateCents: number;
  maxRateCents: number;
};

function num(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function feeConfig(env: NodeJS.ProcessEnv = process.env): FeeConfig {
  return {
    platformFeePct: num(env.PLATFORM_FEE_PCT, 10),
    serviceFeeCents: Math.round(num(env.SERVICE_FEE_CENTS, 150)),
    instantPayoutFeePct: num(env.INSTANT_PAYOUT_FEE_PCT, 1.5),
    minRateCents: Math.round(num(env.RATE_MIN_CENTS, 1000)),
    maxRateCents: Math.round(num(env.RATE_MAX_CENTS, 15000)),
  };
}

export const SESSION_LENGTHS = [30, 60] as const;
export type SessionLength = (typeof SESSION_LENGTHS)[number];

export type PriceBreakdown = {
  /** The tutor's price for this length (a 30-min session is half the hourly rate). */
  priceCents: number;
  platformFeeCents: number;
  serviceFeeCents: number;
  /** What the learner pays. */
  totalCents: number;
  /** What the tutor receives once the session is confirmed. */
  tutorCents: number;
};

export function priceFor(hourlyRateCents: number, minutes: SessionLength, fees: FeeConfig = feeConfig()): PriceBreakdown {
  const priceCents = Math.round((hourlyRateCents * minutes) / 60);
  const platformFeeCents = Math.round((priceCents * fees.platformFeePct) / 100);
  return {
    priceCents,
    platformFeeCents,
    serviceFeeCents: fees.serviceFeeCents,
    totalCents: priceCents + fees.serviceFeeCents,
    tutorCents: priceCents - platformFeeCents,
  };
}

/** A per-subject override wins over the base rate. */
export function rateFor(baseRateCents: number | null, overrideCents: number | null | undefined): number | null {
  return overrideCents ?? baseRateCents;
}

/** Rates are whole dollars within the configured range. Returns an error message, or null. */
export function rateProblem(cents: number, fees: FeeConfig = feeConfig()): string | null {
  if (!Number.isInteger(cents) || cents % 100 !== 0) return "Use a whole-dollar rate.";
  if (cents < fees.minRateCents || cents > fees.maxRateCents) {
    return `Rates are $${fees.minRateCents / 100}–$${fees.maxRateCents / 100} an hour.`;
  }
  return null;
}

export const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;

// ─── Ages ────────────────────────────────────────────────────────────────────

/** Whole years old on `now` (birth dates are stored as UTC midnight). */
export function ageOn(birthDate: Date, now = new Date()): number {
  let age = now.getUTCFullYear() - birthDate.getUTCFullYear();
  const m = now.getUTCMonth() - birthDate.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < birthDate.getUTCDate())) age--;
  return age;
}

/** Independent tutors: 16+ (16–17 are paid to a parent-held account). */
export const MIN_INDEPENDENT_TUTOR_AGE = 16;
/** Independent learners: 13+ (COPPA). */
export const MIN_INDEPENDENT_LEARNER_AGE = 13;

export function isMinor(birthDate: Date | null, now = new Date()): boolean {
  return !birthDate || ageOn(birthDate, now) < 18;
}

/** Why this birth date can't use the independent path in this role, or null when it can. */
export function independentAgeProblem(role: "learner" | "tutor", birthDate: Date, now = new Date()): string | null {
  const age = ageOn(birthDate, now);
  if (age > 100 || birthDate > now) return "Check your date of birth.";
  if (role === "tutor" && age < MIN_INDEPENDENT_TUTOR_AGE) return `Independent tutors need to be at least ${MIN_INDEPENDENT_TUTOR_AGE}.`;
  if (role === "learner" && age < MIN_INDEPENDENT_LEARNER_AGE) return `You need to be at least ${MIN_INDEPENDENT_LEARNER_AGE} to sign up on your own.`;
  return null;
}

/** Two-letter US state codes (independent users list a city and state instead of a school). */
export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
  "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD",
  "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
] as const;

// ─── Independent tutor setup ─────────────────────────────────────────────────

export type SetupStep = { key: "profile" | "rate" | "payout" | "id" | "consent"; label: string; done: boolean };

/**
 * What an independent tutor still has to finish before learners can find them (rule 3): a rate,
 * a payout method, a passed ID check and, under 18, an approved parent consent. Google is optional
 * (TierUp's organizer hosts the Meets). Pausing is checked separately.
 */
export function independentSetup(p: {
  profile: { baseRateCents: number | null; payoutsEnabled: boolean; idVerificationStatus: "pending" | "verified" | "failed" } | null;
  minor: boolean;
  consentApproved: boolean;
  /** The tutor profile (SPEC §3) is complete and not hidden. Left out by older callers: counted as done. */
  profileListed?: boolean;
}): SetupStep[] {
  return [
    ...(p.profileListed === undefined ? [] : [{ key: "profile" as const, label: "Your profile", done: p.profileListed }]),
    { key: "rate", label: "Hourly rate", done: !!p.profile?.baseRateCents },
    { key: "payout", label: "Payout method", done: !!p.profile?.payoutsEnabled },
    { key: "id", label: "ID check", done: p.profile?.idVerificationStatus === "verified" },
    ...(p.minor ? [{ key: "consent" as const, label: "Parent consent", done: p.consentApproved }] : []),
  ];
}

/**
 * Rule 4: an independent tutor is discoverable only with a complete, unhidden profile, a rate, a payout
 * account Stripe can pay out to, a passed ID check, an approved parent consent if under 18, and not paused by
 * Trust & Safety (pauses are per path).
 * (Google is optional: TierUp's organizer hosts the Meets.)
 */
export function isIndependentDiscoverable(
  t: {
    onboardedAt: Date | null;
    birthDate: Date | null;
    paths: { role: string; path: string }[];
    independentTutor: { baseRateCents: number | null; payoutAccountRef: string | null; payoutsEnabled: boolean; idVerificationStatus: string } | null;
    consent: { status: string } | null;
    tutorStatus: { pausedIndependent: boolean } | null;
    tutorProfiles: { path: string; completeness: number; hiddenAt: Date | null }[];
  },
  now = new Date(),
): boolean {
  const p = t.independentTutor;
  return (
    t.tutorProfiles.some((x) => x.path === "independent" && x.completeness === 100 && !x.hiddenAt) &&
    !!t.onboardedAt &&
    t.paths.some((x) => x.role === "tutor" && x.path === "independent") &&
    !!p?.baseRateCents &&
    !!p.payoutAccountRef &&
    p.payoutsEnabled &&
    p.idVerificationStatus === "verified" &&
    (!isMinor(t.birthDate, now) || t.consent?.status === "approved") &&
    !t.tutorStatus?.pausedIndependent
  );
}

/** Born on or before this date means 18 or older on `now`. */
export function adultCutoff(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate()));
}

// ─── Payout schedule ─────────────────────────────────────────────────────────

export type PayoutScheduleName = "weekly" | "biweekly" | "monthly";
/** A calendar day (in the tutor's time zone); weekday 0 = Sunday. */
export type CalendarDay = { year: number; month: number; day: number; weekday: number };

const FRIDAY = 5;

/** ISO-8601 week number of a calendar day. */
function isoWeek(d: CalendarDay): number {
  const date = new Date(Date.UTC(d.year, d.month - 1, d.day));
  const thursday = new Date(date.getTime() + (3 - ((d.weekday + 6) % 7)) * 86400000);
  const jan1 = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  return 1 + Math.floor((thursday.getTime() - jan1.getTime()) / (7 * 86400000));
}

/** Payouts go out on Fridays: every week, every other (even ISO) week, or the first Friday of the month. */
export function isPayoutDay(schedule: PayoutScheduleName, d: CalendarDay): boolean {
  if (d.weekday !== FRIDAY) return false;
  if (schedule === "biweekly") return isoWeek(d) % 2 === 0;
  if (schedule === "monthly") return d.day <= 7;
  return true;
}

/** Today (or the next) payout day on this schedule, from a calendar day. */
export function nextPayoutDay(schedule: PayoutScheduleName, from: CalendarDay): CalendarDay {
  for (let i = 0; i < 40; i++) {
    const date = new Date(Date.UTC(from.year, from.month - 1, from.day + i));
    const d = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday: date.getUTCDay() };
    if (isPayoutDay(schedule, d)) return d;
  }
  throw new Error("No payout day found");
}

/** The payout's period key: the payout day at UTC midnight. */
export const payoutKey = (d: CalendarDay) => new Date(Date.UTC(d.year, d.month - 1, d.day));

/** Instant (debit card) payouts cost the tutor a fee (rounded to the cent). */
export function instantFeeCents(amountCents: number, fees: FeeConfig = feeConfig()): number {
  return Math.round((amountCents * fees.instantPayoutFeePct) / 100);
}

/**
 * The tutor's share of a paid session: the price minus TierUp's fee, both reduced in proportion
 * when part of the price was refunded after a Trust & Safety review.
 */
export function tutorShareCents(s: { priceCents: number | null; platformFeeCents: number | null; refundedCents?: number | null }): number {
  const price = s.priceCents ?? 0;
  if (price <= 0) return 0;
  const kept = Math.max(0, price - (s.refundedCents ?? 0));
  const fee = Math.round(((s.platformFeeCents ?? 0) * kept) / price);
  return kept - fee;
}
