import "server-only";
import type { PayoutSchedule } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import { parentInstructionsEmail, parentPayoutEmail, setupProblemEmail, stripeApprovedEmail } from "@/server/email/templates";
import { getPayments } from "@/server/integrations/payments";
import { independentListedWhere } from "@/server/policies/discoverability";
import { feeConfig, independentSetup, isMinor, offeringsProblem, rateFor, rateProblem, stripeStatus } from "@/server/policies/independent";
import { stripeConnectEnabled } from "@/server/policies/rules";
import { hasPayInstructions } from "@/server/services/pay-instructions";
import { displayName } from "@/lib/names";

// Independent tutor setup (screens 2d, 2e, 2f): rate, payout account, ID check and Meet settings.

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";

async function independentTutor(userId: string) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      paths: true,
      consent: true,
      tutorStatus: true,
      independentTutor: true,
      independentSubjects: { include: { subject: true }, orderBy: { subject: { name: "asc" } } },
      accounts: { where: { provider: "google" }, select: { providerAccountId: true } },
      tutorProfiles: { where: { path: "independent" } },
    },
  });
  if (!user.paths.some((p) => p.role === "tutor" && p.path === "independent") || !user.independentTutor) {
    throw new UserError("This is for independent tutors.");
  }
  return { ...user, independentTutor: user.independentTutor };
}

// ─── Overview ───────────────────────────────────────────────────────────────

export async function setupView(userId: string) {
  const user = await independentTutor(userId);
  const minor = isMinor(user.birthDate);
  const p = user.independentTutor;
  const hasInstructions = await hasPayInstructions(userId);
  return {
    minor,
    /** What the tutor offers (FEATURE_SPEC §1). */
    offerings: { volunteerOn: p.volunteerOn, paidOn: p.paidOn, payDirectOn: p.payDirectOn, payStripeOn: p.payStripeOn, rateCents: p.baseRateCents },
    stripeStatus: stripeStatus(p),
    /** STRIPE_CONNECT=on: "Through TierUp, with Stripe" can be offered at all. */
    stripeConnect: stripeConnectEnabled(),
    hasInstructions,
    steps: independentSetup({
      profile: p,
      minor,
      hasInstructions,
      consentApproved: user.consent?.status === "approved",
      profileListed: user.tutorProfiles.some((t) => t.path === "independent" && t.completeness === 100 && !t.hiddenAt),
    }),
    // Payouts aren't enabled until Stripe has everything; independentSetup() only checks the account exists.
    payout: { ref: p.payoutAccountRef, enabled: p.payoutsEnabled, provider: p.payoutProvider, last4: p.payoutLast4, schedule: p.payoutSchedule, holder: p.payoutHolder },
    idStatus: p.idVerificationStatus,
    consent: user.consent ? { status: user.consent.status, parentEmail: user.consent.parentEmail } : null,
    meet: {
      email: p.googleAccountEmail ?? (user.email.endsWith("@gmail.com") || user.accounts.length ? user.email : ""),
      connected: p.googleConnected,
      addToCalendar: p.addToCalendar,
      lobbyEnabled: p.lobbyEnabled,
    },
  };
}

// ─── Rates (2d) ─────────────────────────────────────────────────────────────

/** "Typical for Algebra II: $18–30": the middle half of active rates, only with 5+ tutors. */
export async function typicalRange(subjectId: string, excludeTutorId?: string): Promise<[number, number] | null> {
  const rows = await db.independentTutorSubject.findMany({
    // Tutors with paid sessions on only: a rate kept while paid is off isn't charged.
    where: { subjectId, tutorId: excludeTutorId ? { not: excludeTutorId } : undefined, tutor: { AND: [independentListedWhere(), { independentTutor: { is: { paidOn: true } } }] } },
    select: { rateCents: true, tutor: { select: { independentTutor: { select: { baseRateCents: true } } } } },
  });
  const rates = rows
    .map((r) => rateFor(r.tutor.independentTutor?.baseRateCents ?? null, r.rateCents))
    .filter((r): r is number => r !== null)
    .sort((a, b) => a - b);
  if (rates.length < 5) return null;
  const at = (q: number) => rates[Math.min(rates.length - 1, Math.round(q * (rates.length - 1)))]!;
  return [Math.round(at(0.25) / 100) * 100, Math.round(at(0.75) / 100) * 100];
}

export async function rateView(userId: string) {
  const user = await independentTutor(userId);
  const subjects = await Promise.all(
    user.independentSubjects.map(async (s) => ({ id: s.subjectId, name: s.subject.name, rateCents: s.rateCents, typical: await typicalRange(s.subjectId, userId) })),
  );
  const fees = feeConfig();
  return { baseRateCents: user.independentTutor.baseRateCents, subjects, fees: { platformFeePct: fees.platformFeePct, min: fees.minRateCents, max: fees.maxRateCents } };
}

export const ratesSchema = z.object({
  baseRateCents: z.number().int(),
  /** subjectId → override in cents, or null to use the base rate. */
  overrides: z.record(z.string(), z.number().int().nullable()).default({}),
});

export async function saveRates(userId: string, raw: z.input<typeof ratesSchema>) {
  const input = ratesSchema.parse(raw);
  const user = await independentTutor(userId);
  const fees = feeConfig();
  const baseProblem = rateProblem(input.baseRateCents, fees);
  if (baseProblem) throw new UserError(baseProblem);
  const own = new Set(user.independentSubjects.map((s) => s.subjectId));
  for (const [subjectId, cents] of Object.entries(input.overrides)) {
    if (!own.has(subjectId)) throw new UserError("That subject isn't one of yours.");
    const problem = cents === null ? null : rateProblem(cents, fees);
    if (problem) throw new UserError(problem);
  }
  // Rates are stored once here; each booking copies the rate, so changes only affect new bookings.
  await db.$transaction([
    db.independentTutorProfile.update({ where: { tutorId: userId }, data: { baseRateCents: input.baseRateCents } }),
    ...Object.entries(input.overrides).map(([subjectId, cents]) =>
      db.independentTutorSubject.update({ where: { tutorId_subjectId: { tutorId: userId, subjectId } }, data: { rateCents: cents === input.baseRateCents ? null : cents } }),
    ),
  ]);
  return { toast: "Rates saved. They apply to new bookings" };
}

// ─── Payout method (2e) ─────────────────────────────────────────────────────

export const payoutSchema = z.object({
  provider: z.enum(["stripe_bank", "debit_instant"]),
  schedule: z.enum(["weekly", "biweekly", "monthly"]),
});

/**
 * Saves the payout choice and returns where to go next: Stripe's hosted onboarding, or (under 18)
 * nothing, because the parent or guardian sets up and holds the account from their consent link.
 */
export async function startPayoutSetup(userId: string, raw: z.input<typeof payoutSchema>): Promise<{ url: string } | { parent: string }> {
  const input = payoutSchema.parse(raw);
  const user = await independentTutor(userId);
  await db.independentTutorProfile.update({
    where: { tutorId: userId },
    data: { payoutProvider: input.provider, payoutSchedule: input.schedule as PayoutSchedule },
  });

  if (isMinor(user.birthDate)) {
    if (!user.consent) throw new UserError("Add a parent or guardian first. They hold the account your pay goes to.");
    await sendEmailSafely(
      parentPayoutEmail({ to: user.consent.parentEmail, studentName: displayName(user.name), url: `${appUrl()}/consent/${user.consent.token}` }),
    );
    return { parent: user.consent.parentEmail };
  }

  const payments = await getPayments();
  let accountId = user.independentTutor.payoutAccountRef;
  if (!accountId) {
    accountId = await payments.createPayoutAccount({ email: user.email, tutorId: userId });
    await db.independentTutorProfile.update({ where: { tutorId: userId }, data: { payoutAccountRef: accountId, payoutHolder: "tutor" } });
  }
  const url = await payments.payoutOnboardingUrl({
    accountId,
    refreshUrl: `${appUrl()}/dashboard/setup/payout?refresh=1`,
    returnUrl: `${appUrl()}/dashboard/setup/payout?done=1`,
  });
  return { url };
}

/** Re-reads the payout account from Stripe (on return from onboarding, and from webhooks). */
export async function syncPayoutAccount(tutorId: string) {
  const profile = await db.independentTutorProfile.findUnique({ where: { tutorId } });
  if (!profile?.payoutAccountRef) return null;
  const status = await (await getPayments()).payoutAccountStatus(profile.payoutAccountRef);
  // Stripe stopped working: only "Through TierUp" stops being offered; the tutor stays listed (FEATURE_SPEC §5).
  if (profile.payoutsEnabled && !status.payoutsEnabled && profile.payStripeOn) await notifySetupProblem(tutorId, "payout");
  // Stripe just finished: "Through TierUp" opens to learners.
  if (!profile.payoutsEnabled && status.payoutsEnabled) {
    const tutor = await db.user.findUniqueOrThrow({ where: { id: tutorId } });
    await sendEmailSafely(stripeApprovedEmail({ to: tutor.email, url: `${appUrl()}/dashboard` }));
  }
  await db.independentTutorProfile.update({
    where: { tutorId },
    data: {
      payoutsEnabled: status.payoutsEnabled,
      payoutLast4: status.last4,
      // What they actually added in Stripe wins over the earlier choice.
      ...(status.kind ? { payoutProvider: status.kind === "card" ? "debit_instant" : "stripe_bank" } : {}),
    },
  });
  return status;
}

// ─── Offerings (onboarding step 6, the dashboard's "You offer" and "Get paid") ──

export const offeringsSchema = z.object({
  volunteerOn: z.boolean().optional(),
  paidOn: z.boolean().optional(),
  payDirectOn: z.boolean().optional(),
  payStripeOn: z.boolean().optional(),
  /** The hourly rate for paid sessions (kept while paid is off). */
  rateCents: z.number().int().optional(),
});

/**
 * Changes what a tutor offers (FEATURE_SPEC §1, §8 rule 4). Applies to new bookings only: booked sessions keep the
 * type and price they were booked with, so this never touches them. Refused when it would turn off every offering,
 * or every way to get paid while paid is on (the database's CHECK constraints back this up).
 */
export async function updateTutorOfferings(userId: string, raw: z.input<typeof offeringsSchema>) {
  const input = offeringsSchema.parse(raw);
  const user = await independentTutor(userId);
  const p = user.independentTutor;
  if (input.payStripeOn && !p.payStripeOn && !stripeConnectEnabled()) throw new UserError("Paying through TierUp isn't open yet.");
  const next = {
    volunteerOn: input.volunteerOn ?? p.volunteerOn,
    paidOn: input.paidOn ?? p.paidOn,
    payDirectOn: input.payDirectOn ?? p.payDirectOn,
    payStripeOn: input.payStripeOn ?? p.payStripeOn,
    baseRateCents: input.rateCents ?? p.baseRateCents,
  };
  const problem = offeringsProblem(next);
  if (problem) throw new UserError(problem);
  await db.independentTutorProfile.update({ where: { tutorId: userId }, data: next });

  // Under 18, direct payment just turned on without instructions: the parent adds them from their consent link.
  const directNow = next.paidOn && next.payDirectOn;
  const directBefore = p.paidOn && p.payDirectOn;
  if (directNow && !directBefore && isMinor(user.birthDate) && user.consent && !(await hasPayInstructions(userId))) {
    await sendEmailSafely(parentInstructionsEmail({ to: user.consent.parentEmail, studentName: displayName(user.name), url: `${appUrl()}/consent/${user.consent.token}` }));
  }

  const toast =
    input.volunteerOn === false
      ? "Volunteer sessions off for new bookings."
      : input.volunteerOn === true && !p.volunteerOn
        ? "Volunteer sessions on. Learners can book you for free."
        : input.paidOn === false
          ? "Paid sessions off for new bookings. Booked ones keep their price."
          : input.paidOn === true && !p.paidOn
            ? `Paid sessions on at $${next.baseRateCents! / 100}/hr.`
            : "Saved. Changes apply to new bookings.";
  return {
    toast,
    /** Stripe was just switched on and isn't set up: the page offers "Start Stripe setup". */
    stripeNeeded: next.paidOn && next.payStripeOn && stripeStatus(p) === "none",
  };
}

export async function savePayoutSchedule(userId: string, schedule: PayoutSchedule) {
  await independentTutor(userId);
  await db.independentTutorProfile.update({ where: { tutorId: userId }, data: { payoutSchedule: z.enum(["weekly", "biweekly", "monthly"]).parse(schedule) } });
  return { toast: "Payout schedule saved" };
}

/**
 * Under 18: the parent or guardian, from their consent link, creates and holds the payout account.
 * Returns Stripe's onboarding URL. The consent must already be approved.
 */
export async function startParentPayoutSetup(consentToken: string) {
  const consent = await db.parentConsent.findUnique({ where: { token: consentToken }, include: { student: { include: { independentTutor: true } } } });
  if (!consent) throw new UserError("This link isn't valid.");
  if (consent.status !== "approved") throw new UserError("Approve your child's account first.");
  const profile = consent.student.independentTutor;
  if (!profile) throw new UserError("Your child isn't an independent tutor.");
  const payments = await getPayments();
  let accountId = profile.payoutAccountRef;
  if (!accountId) {
    accountId = await payments.createPayoutAccount({ email: consent.parentEmail, tutorId: consent.studentId });
    await db.independentTutorProfile.update({ where: { tutorId: consent.studentId }, data: { payoutAccountRef: accountId, payoutHolder: "parent" } });
  }
  return payments.payoutOnboardingUrl({
    accountId,
    refreshUrl: `${appUrl()}/consent/${consentToken}?payout=refresh`,
    returnUrl: `${appUrl()}/consent/${consentToken}?payout=done`,
  });
}

// ─── ID check ───────────────────────────────────────────────────────────────

export async function startIdCheck(userId: string) {
  const user = await independentTutor(userId);
  if (user.independentTutor.idVerificationStatus === "verified") throw new UserError("Your ID is already verified.");
  const session = await (await getPayments()).createIdCheck({ tutorId: userId, returnUrl: `${appUrl()}/dashboard/setup?id=done` });
  await db.independentTutorProfile.update({ where: { tutorId: userId }, data: { idVerificationRef: session.id, idVerificationStatus: "pending" } });
  return { url: session.url };
}

export async function syncIdCheck(tutorId: string) {
  const profile = await db.independentTutorProfile.findUnique({ where: { tutorId } });
  if (!profile?.idVerificationRef || profile.idVerificationStatus === "verified") return profile?.idVerificationStatus ?? null;
  const status = await (await getPayments()).idCheckStatus(profile.idVerificationRef);
  await db.independentTutorProfile.update({ where: { tutorId }, data: { idVerificationStatus: status } });
  if (status === "failed" && profile.idVerificationStatus !== "failed") await notifySetupProblem(tutorId, "id");
  return status;
}

async function notifySetupProblem(tutorId: string, problem: "id" | "payout") {
  const tutor = await db.user.findUniqueOrThrow({ where: { id: tutorId }, include: { independentTutor: true, consent: true } });
  const url = `${appUrl()}/dashboard/setup${problem === "payout" ? "/payout" : ""}`;
  await sendEmailSafely(setupProblemEmail({ to: tutor.email, problem, url }));
  // A parent-held payout account is the parent's to fix.
  if (problem === "payout" && tutor.independentTutor?.payoutHolder === "parent" && tutor.consent) {
    await sendEmailSafely(setupProblemEmail({ to: tutor.consent.parentEmail, problem, url: `${appUrl()}/consent/${tutor.consent.token}` }));
  }
}

// ─── Google Meet (2f) ───────────────────────────────────────────────────────

export const meetSchema = z.object({
  googleEmail: z.union([z.string().trim().toLowerCase().email("Enter your Google account email"), z.literal("")]),
  addToCalendar: z.boolean(),
  lobbyEnabled: z.boolean(),
});

/**
 * TierUp's Workspace organizer creates every Meet, so there's nothing to authorize. The tutor's
 * Google email is added as a guest, which puts each session on their Google Calendar.
 */
export async function saveMeetSettings(userId: string, raw: z.input<typeof meetSchema>) {
  const input = meetSchema.parse(raw);
  await independentTutor(userId);
  await db.independentTutorProfile.update({
    where: { tutorId: userId },
    data: {
      googleAccountEmail: input.googleEmail || null,
      googleConnected: !!input.googleEmail,
      addToCalendar: input.addToCalendar,
      lobbyEnabled: input.lobbyEnabled,
    },
  });
  return { toast: "Meet settings saved" };
}
