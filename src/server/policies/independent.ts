// Pure rules for the independent path, shared by services, the UI and tests.
// Money is always integer USD cents.

/** Fee settings, from the environment so they're never scattered as constants. */
export type FeeConfig = {
  /** TierUp's cut of the tutor's price, in percent. */
  platformFeePct: number;
  /** Flat fee the learner pays on top of the price. */
  serviceFeeCents: number;
  /** Charged on instant (debit card) payouts, in percent. */
  instantPayoutFeePct: number;
  /**
   * TierUp's booking fee on direct-payment bookings, charged by card on TierUp's own Stripe account (per session).
   * 0 by default for now (decided 2026-12-02: no fee until volunteers start converting to paid; BOOKING_FEE_CENTS=100
   * turns the $1 fee on). With 0, a direct booking makes no charge at all.
   */
  bookingFeeCents: number;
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
    bookingFeeCents: Math.round(num(env.BOOKING_FEE_CENTS, 0)),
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

// ─── Offerings: volunteer, paid directly, paid with Stripe (FEATURE_SPEC 2026-12-02) ────

/** A learner may hold this many upcoming free (volunteer) sessions at a time (decided 2026-12-01). */
export const MAX_UPCOMING_FREE_SESSIONS = 1;

/** What a tutor offers, as stored on IndependentTutorProfile. */
export type Offerings = {
  volunteerOn: boolean;
  paidOn: boolean;
  payDirectOn: boolean;
  payStripeOn: boolean;
  baseRateCents: number | null;
  payoutAccountRef: string | null;
  payoutsEnabled: boolean;
};

/**
 * Stripe can take this tutor's share: the connected account exists and transfers and payouts are active.
 * (TierUp is the merchant under separate charges and transfers, so a tutor's account never takes charges
 * itself: payoutsEnabled is the spec's "charges and payouts enabled".)
 */
export function stripeReady(p: { payoutAccountRef: string | null; payoutsEnabled: boolean } | null | undefined): boolean {
  return !!p?.payoutAccountRef && !!p.payoutsEnabled;
}

export type StripeStatus = "none" | "pending" | "ready";

/** FEATURE_SPEC §1: derived from the Stripe fields, so it can't drift from them. */
export function stripeStatus(p: { payoutAccountRef: string | null; payoutsEnabled: boolean } | null | undefined): StripeStatus {
  if (!p?.payoutAccountRef) return "none";
  return p.payoutsEnabled ? "ready" : "pending";
}

/** Facts from outside the profile that decide what can be booked. */
export type BookingContext = {
  /** Payment instructions are on file (and not removed by Trust & Safety). */
  hasInstructions: boolean;
  /** STRIPE_CONNECT=on: paying through TierUp with Stripe is open at all. */
  stripeConnect: boolean;
};

/**
 * What a learner can book with this tutor right now (FEATURE_SPEC §1 and §8 rule 3):
 * - free (volunteer) when volunteering is on;
 * - paid directly when paid and direct are on, with a rate and payment instructions on file;
 * - paid through TierUp when paid and Stripe are on, with a rate, Stripe ready, and Stripe Connect open.
 */
export function bookableOptions(t: Offerings, ctx: BookingContext) {
  const rate = !!t.baseRateCents;
  return {
    volunteer: t.volunteerOn,
    direct: t.paidOn && t.payDirectOn && rate && ctx.hasInstructions,
    stripe: t.paidOn && t.payStripeOn && rate && ctx.stripeConnect && stripeReady(t),
  };
}

export const anyBookable = (o: ReturnType<typeof bookableOptions>) => o.volunteer || o.direct || o.stripe;

/** FEATURE_SPEC §8 rule 4: why these offerings can't be saved, or null. */
export function offeringsProblem(next: Pick<Offerings, "volunteerOn" | "paidOn" | "payDirectOn" | "payStripeOn" | "baseRateCents">, fees: FeeConfig = feeConfig()): string | null {
  if (!next.volunteerOn && !next.paidOn) return "Keep at least one on. To stop tutoring for now, pause your profile.";
  if (next.paidOn && !next.payDirectOn && !next.payStripeOn) return "Pick at least one way to get paid.";
  if (next.paidOn) {
    if (!next.baseRateCents) return "Set an hourly rate for paid sessions.";
    return rateProblem(next.baseRateCents, fees);
  }
  return null;
}

export type BookingChoice = { sessionType: "volunteer" } | { sessionType: "paid"; payMethod: "direct" | "stripe" };

export type BookingPrice = {
  sessionType: "volunteer" | "paid";
  payMethod: "none" | "direct" | "stripe";
  rateCentsAtBooking: number | null;
  /** The tutor's price for this length: paid through TierUp, or to the tutor's family directly. */
  priceCents: number | null;
  /** Stripe only: the learner's service fee and TierUp's cut. */
  serviceFeeCents: number | null;
  platformFeeCents: number | null;
  /** Direct only: TierUp's booking fee. */
  bookingFeeCents: number | null;
  /** What's charged by card now, on TierUp's Stripe account: nothing, the $1 fee, or the price + service fee. */
  chargeCents: number;
};

export class BookingNotOffered extends Error {}

/**
 * FEATURE_SPEC §8 rules 1–3: the one place a session's money comes from, using the tutor's offerings at booking
 * time. Throws BookingNotOffered when the tutor doesn't offer that choice right now.
 */
export function priceBooking(
  t: Offerings,
  subjectRateCents: number | null | undefined,
  minutes: SessionLength,
  choice: BookingChoice,
  ctx: BookingContext,
  fees: FeeConfig = feeConfig(),
): BookingPrice {
  const can = bookableOptions(t, ctx);
  if (choice.sessionType === "volunteer") {
    if (!can.volunteer) throw new BookingNotOffered("This tutor isn't taking free sessions right now.");
    return { sessionType: "volunteer", payMethod: "none", rateCentsAtBooking: null, priceCents: null, serviceFeeCents: null, platformFeeCents: null, bookingFeeCents: null, chargeCents: 0 };
  }
  if (choice.payMethod === "direct" && !can.direct) throw new BookingNotOffered("This tutor can't be paid directly right now.");
  if (choice.payMethod === "stripe" && !can.stripe) throw new BookingNotOffered("This tutor can't be paid through TierUp right now.");
  const rate = rateFor(t.baseRateCents, subjectRateCents)!;
  const p = priceFor(rate, minutes, fees);
  if (choice.payMethod === "direct") {
    return {
      sessionType: "paid",
      payMethod: "direct",
      rateCentsAtBooking: rate,
      priceCents: p.priceCents,
      serviceFeeCents: null,
      platformFeeCents: null,
      bookingFeeCents: fees.bookingFeeCents,
      chargeCents: fees.bookingFeeCents,
    };
  }
  return {
    sessionType: "paid",
    payMethod: "stripe",
    rateCentsAtBooking: rate,
    priceCents: p.priceCents,
    serviceFeeCents: p.serviceFeeCents,
    platformFeeCents: p.platformFeeCents,
    bookingFeeCents: null,
    chargeCents: p.totalCents,
  };
}

/** "Free", "$18/hr" or "Free or $18/hr" (cards, profile). */
export function offeringsPriceText(o: { volunteer: boolean; paid: boolean; rateCents: number | null }): string {
  const paid = o.paid && o.rateCents ? `${dollars(o.rateCents)}/hr` : null;
  if (o.volunteer && paid) return `Free or ${paid}`;
  return paid ?? "Free";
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

/** Independent tutors: 13+, like learners (decided 2026-12-02; was 16). Under 18 needs parent consent and TierUp's approval. */
export const MIN_INDEPENDENT_TUTOR_AGE = 13;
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

export type SetupStep = { key: "profile" | "rate" | "instructions" | "id" | "consent"; label: string; done: boolean };

/**
 * What an independent tutor still has to finish: a passed ID check and, under 18, an approved parent consent
 * (these decide listing), plus a rate when paid is on and payment instructions when they're paid directly (these
 * decide which paid options learners see). Stripe is optional and never a setup step: the dashboard's "Get paid"
 * row shows its status. Google is optional (TierUp's organizer hosts the Meets). Pausing is checked separately.
 */
export function independentSetup(p: {
  profile: (Pick<Offerings, "paidOn" | "payDirectOn" | "baseRateCents"> & { idVerificationStatus: "pending" | "verified" | "failed" }) | null;
  /** Direct-payment instructions are on file. Left out by callers that don't show that step. */
  hasInstructions?: boolean;
  minor: boolean;
  consentApproved: boolean;
  /** The tutor profile (SPEC §3) is complete and not hidden. Left out by older callers: counted as done. */
  profileListed?: boolean;
}): SetupStep[] {
  return [
    ...(p.profileListed === undefined ? [] : [{ key: "profile" as const, label: "Your profile", done: p.profileListed }]),
    ...(p.profile?.paidOn ? [{ key: "rate" as const, label: "Hourly rate", done: !!p.profile.baseRateCents }] : []),
    ...(p.profile?.paidOn && p.profile.payDirectOn && p.hasInstructions !== undefined
      ? [{ key: "instructions" as const, label: "Payment instructions (from your parent)", done: p.hasInstructions }]
      : []),
    { key: "id", label: "Approved by TierUp", done: p.profile?.idVerificationStatus === "verified" },
    ...(p.minor ? [{ key: "consent" as const, label: "Parent consent", done: p.consentApproved }] : []),
  ];
}

/**
 * FEATURE_SPEC §5 "Listing": an independent tutor is listed right away with a complete, unhidden profile, a passed
 * ID check, an approved parent consent if under 18, and not paused by Trust & Safety (pauses are per path).
 * Offerings and Stripe never affect listing; which sessions can be booked is bookableOptions().
 * (Google is optional: TierUp's organizer hosts the Meets. independentListedWhere() is the same rule as a query.)
 */
export function isIndependentListed(
  t: {
    onboardedAt: Date | null;
    birthDate: Date | null;
    paths: { role: string; path: string }[];
    independentTutor: { idVerificationStatus: string } | null;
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
    !!p &&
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

// ─── Attendance (volunteer auto-confirm) ─────────────────────────────────────

/** Share of the booked slot both people must have been in the Meet for. */
export const MEET_ATTENDANCE_SHARE = 0.8;

type Interval = { joinedAt: Date; leftAt: Date | null };

/** Minutes of the slot [start, end) covered by these intervals (overlaps counted once). */
export function minutesInSlot(intervals: Interval[], start: Date, end: Date): number {
  const clipped = intervals
    .map((i) => [Math.max(i.joinedAt.getTime(), start.getTime()), Math.min((i.leftAt ?? end).getTime(), end.getTime())] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let curA = -1;
  let curB = -1;
  for (const [a, b] of clipped) {
    if (a > curB) {
      total += curB - curA;
      curA = a;
      curB = b;
    } else curB = Math.max(curB, b);
  }
  total += curB - curA;
  return total / 60000;
}

/**
 * FEATURE_SPEC §1 "After the session": a volunteer session confirms itself after 48 h only if attendance
 * shows both people were there: both checked in at the library, or both were in the Meet for at least 80%
 * of the booked slot.
 */
export function attendanceProves(s: {
  format: "online" | "in_person";
  startsAt: Date;
  durationMin: number;
  learnerId: string;
  tutorId: string;
  learnerCheckInAt: Date | null;
  tutorCheckInAt: Date | null;
  attendance: (Interval & { userId: string })[];
}): boolean {
  if (s.format === "in_person") return !!s.learnerCheckInAt && !!s.tutorCheckInAt;
  const end = new Date(s.startsAt.getTime() + s.durationMin * 60000);
  const need = s.durationMin * MEET_ATTENDANCE_SHARE;
  const mins = (userId: string) => minutesInSlot(s.attendance.filter((a) => a.userId === userId), s.startsAt, end);
  return mins(s.learnerId) >= need - 1e-9 && mins(s.tutorId) >= need - 1e-9;
}
