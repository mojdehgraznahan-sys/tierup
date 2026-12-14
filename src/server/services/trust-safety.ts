import "server-only";
import type { Role } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import {
  disputeDecisionEmail,
  paymentRefundedEmail,
  profileHiddenEmail,
  safetyPausedEmail,
  safetyReportAlertEmail,
  safetyWarningEmail,
  sessionCancelledEmail,
  setupProblemEmail,
  tutorApprovedEmail,
} from "@/server/email/templates";
import { releaseHold } from "@/server/services/independent-booking";
import { getMeetProvider } from "@/server/integrations/meet";
import { getPayments } from "@/server/integrations/payments";
import { isAdminEmail } from "@/server/policies/admin";
import { stripeConnectEnabled } from "@/server/policies/rules";
import { dollars, isIndependentListed, isMinor, stripeStatus, tutorShareCents } from "@/server/policies/independent";
import { checkInState } from "@/server/services/checkin";
import { addVolunteerHours, notifyVolunteerHours, refundBookingFee, whenText } from "@/server/services/independent-sessions";
import { removePayInstructions } from "@/server/services/pay-instructions";
import { applyReviewAction, reviewActionSchema, reviewForModerators, type ReviewAction } from "@/server/services/reviews";
import { DEFAULT_TZ } from "@/lib/windows";
import { displayName } from "@/lib/names";

// TierUp's Trust & Safety team: the independent path's moderators. They see independent chats,
// sessions, refund reviews and reports, and nothing from the school path (school staff never see
// independent data either). Admins (ADMIN_EMAILS) add and remove team members.

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";
type Actor = { id: string; roles: Role[] };

function assertSafety(actor: Actor) {
  if (!actor.roles.includes("trust_safety")) throw new UserError("Trust & Safety only.");
}

// ─── Team (admins) ──────────────────────────────────────────────────────────

const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address");

export async function safetyTeam(admin: { email: string }) {
  if (!isAdminEmail(admin.email)) throw new UserError("Admins only.");
  const team = await db.user.findMany({ where: { roles: { has: "trust_safety" } }, orderBy: { email: "asc" } });
  return team.map((u) => ({ id: u.id, email: u.email, name: u.name }));
}

/** Gives an account the Trust & Safety role (creating it if they haven't signed in yet). Never a student account. */
export async function addSafetyMember(admin: { email: string }, rawEmail: string) {
  if (!isAdminEmail(admin.email)) throw new UserError("Admins only.");
  const email = emailSchema.parse(rawEmail);
  const user = await db.user.findUnique({ where: { email } });
  if (user && (user.roles.includes("learner") || user.roles.includes("tutor") || user.roles.includes("staff"))) {
    throw new UserError("That's a student or school staff account. Use a separate work email for Trust & Safety.");
  }
  if (user) {
    await db.user.update({ where: { id: user.id }, data: { roles: [...new Set([...user.roles, "trust_safety" as const])], onboardedAt: user.onboardedAt ?? new Date() } });
  } else {
    await db.user.create({ data: { email, name: email.split("@")[0], roles: ["trust_safety"], onboardedAt: new Date() } });
  }
  return { toast: `${email} added to Trust & Safety` };
}

export async function removeSafetyMember(admin: { email: string }, userId: string) {
  if (!isAdminEmail(admin.email)) throw new UserError("Admins only.");
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user?.roles.includes("trust_safety")) throw new UserError("Not on the team.");
  await db.user.update({ where: { id: userId }, data: { roles: user.roles.filter((r) => r !== "trust_safety") } });
  // Sign them out so the role is gone right away.
  await db.session.deleteMany({ where: { userId } });
  return { toast: `${user.email} removed from Trust & Safety` };
}

// ─── Refund reviews ─────────────────────────────────────────────────────────

const reviewInclude = {
  subject: true,
  review: true,
  learner: { select: { id: true, name: true, email: true, birthDate: true, timeZone: true, consent: true } },
  tutor: { select: { id: true, name: true, email: true, timeZone: true } },
  reports: { orderBy: { createdAt: "asc" as const } },
  attendance: true,
} as const;

/**
 * A learner's reliability on volunteer sessions (FEATURE_SPEC §1: a late cancellation counts against the
 * learner's reliability, not money): cancellations by the learner under 24 h before the start, and sessions
 * the tutor said the learner didn't show up to, in the last 90 days. Shown to Trust & Safety only.
 */
export async function learnerReliability(learnerIds: string[], now = new Date()) {
  const since = new Date(now.getTime() - 90 * 86400000);
  const rows = await db.tutoringSession.findMany({
    where: {
      learnerId: { in: learnerIds },
      path: "independent",
      // Sessions with no money at stake: volunteer, and paid directly between families.
      OR: [{ sessionType: "volunteer" }, { payMethod: "direct" }],
      startsAt: { gte: since },
      AND: [{ OR: [{ status: "cancelled", cancelledById: { in: learnerIds } }, { learnerShowedUp: false }] }],
    },
    select: { learnerId: true, startsAt: true, cancelledAt: true, cancelledById: true, learnerShowedUp: true },
  });
  const out = new Map<string, { lateCancels: number; noShows: number }>(learnerIds.map((id) => [id, { lateCancels: 0, noShows: 0 }]));
  for (const r of rows) {
    const x = out.get(r.learnerId)!;
    if (r.cancelledById === r.learnerId && r.cancelledAt && isLateCancel(r)) x.lateCancels++;
    if (r.learnerShowedUp === false) x.noShows++;
  }
  return out;
}

const isLateCancel = (s: { startsAt: Date; cancelledAt: Date | null }) => !!s.cancelledAt && s.startsAt.getTime() - s.cancelledAt.getTime() < 24 * 3600000;

/**
 * The review queue, oldest first:
 * - Stripe-paid sessions on hold after "No-show" or "Problem" (refund decisions);
 * - volunteer sessions the learner marked "No-show" or "Problem" (count the hours, or not);
 * - directly paid sessions the learner marked "No-show" or "Problem" (confirm a no-show, which refunds the $1
 *   booking fee, or close it; TierUp can't refund the direct payment).
 */
export async function reviewQueue(actor: Actor) {
  assertSafety(actor);
  const sessions = await db.tutoringSession.findMany({
    where: {
      path: "independent",
      OR: [
        { paymentStatus: "disputed" },
        { sessionType: "volunteer", confirmation: { in: ["no_show", "problem"] }, caseDecidedAt: null, volunteerHour: { is: null } },
        { payMethod: "direct", confirmation: { in: ["no_show", "problem"] }, caseDecidedAt: null },
      ],
    },
    include: reviewInclude,
    orderBy: { startsAt: "asc" },
  });
  const reliability = await learnerReliability([...new Set(sessions.map((s) => s.learnerId))]);
  return sessions.map((s) => ({
    id: s.id,
    volunteer: s.sessionType === "volunteer",
    /** Paid directly between families: the price and TierUp's booking fee (and whether it can still be refunded). */
    direct: s.payMethod === "direct" ? { priceCents: s.priceCents ?? 0, feeCents: s.bookingFeeCents ?? 0, feeRefundable: s.bookingFeeStatus === "paid" } : null,
    learnerReliability: reliability.get(s.learnerId)!,
    threadId: s.threadId,
    learner: displayName(s.learner.name),
    tutor: displayName(s.tutor.name),
    subject: s.subject.name,
    when: whenText(s.startsAt, s.durationMin, DEFAULT_TZ),
    learnerSaid: s.confirmation === "no_show" ? "No-show" : "Problem",
    comment: s.confirmationNote,
    tutorSaid: s.learnerShowedUp === null ? null : s.learnerShowedUp ? "Learner showed up" : "Learner didn't show up",
    tutorFeedback: s.tutorFeedback,
    attendance: s.attendance.map((a) => ({ who: a.userId === s.learnerId ? "Learner" : "Tutor", joinedAt: a.joinedAt, leftAt: a.leftAt })),
    priceCents: s.priceCents ?? 0,
    totalCents: (s.priceCents ?? 0) + (s.serviceFeeCents ?? 0),
    tutorCents: tutorShareCents(s),
  }));
}

export const decisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("refund_full") }),
  z.object({ decision: z.literal("refund_partial"), amountCents: z.number().int().positive() }),
  z.object({ decision: z.literal("release") }),
]);

/**
 * Decides a refund review: refund everything (session price and service fee), refund part of the
 * session price (the tutor's share shrinks in proportion), or release the money to the tutor.
 */
export async function decideReview(actor: Actor, sessionId: string, raw: z.input<typeof decisionSchema>) {
  assertSafety(actor);
  const input = decisionSchema.parse(raw);
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, include: reviewInclude });
  if (!s || s.path !== "independent" || s.paymentStatus !== "disputed" || !s.paymentRef) throw new UserError("This review was already decided.");
  const price = s.priceCents ?? 0;
  const total = price + (s.serviceFeeCents ?? 0);
  if (input.decision === "refund_partial" && input.amountCents >= price) throw new UserError(`A partial refund has to be less than the ${dollars(price)} session price.`);

  const refundCents = input.decision === "refund_full" ? total : input.decision === "refund_partial" ? input.amountCents : 0;
  const { count } = await db.tutoringSession.updateMany({
    where: { id: s.id, paymentStatus: "disputed" },
    data:
      input.decision === "refund_full"
        ? { paymentStatus: "refunded", refundedCents: price }
        : { paymentStatus: "captured", refundedCents: input.decision === "refund_partial" ? input.amountCents : 0 },
  });
  if (count === 0) throw new UserError("This review was already decided.");
  if (refundCents > 0) {
    await (await getPayments()).refundCharge(s.paymentRef, { key: `review-${s.id}`, amountCents: refundCents });
  }
  await db.report.updateMany({
    where: { sessionId: s.id, path: "independent", status: "new" },
    data: { status: "dismissed", handledById: actor.id, actions: { push: input.decision } },
  });

  const subject = s.subject.name;
  const payer = isMinor(s.learner.birthDate) && s.learner.consent ? s.learner.consent.parentEmail : s.learner.email;
  const learnerWhen = whenText(s.startsAt, s.durationMin, s.learner.timeZone ?? DEFAULT_TZ);
  if (refundCents > 0) {
    await sendEmailSafely(
      paymentRefundedEmail({
        to: payer,
        subject,
        when: learnerWhen,
        amount: dollars(refundCents),
        why: input.decision === "refund_full" ? "TierUp's safety team reviewed your report and refunded the session in full." : "TierUp's safety team reviewed your report and refunded part of the session.",
      }),
    );
  }
  const share = tutorShareCents({ ...s, refundedCents: input.decision === "refund_full" ? price : refundCents });
  await sendEmailSafely(
    disputeDecisionEmail({
      to: s.tutor.email,
      subject,
      when: whenText(s.startsAt, s.durationMin, s.tutor.timeZone ?? DEFAULT_TZ),
      outcome:
        input.decision === "release"
          ? `The review found in your favor. ${dollars(share)} goes out with your next payout.`
          : input.decision === "refund_full"
            ? "The learner was refunded in full, so there's no payout for this session."
            : `The learner got a partial refund. ${dollars(share)} goes out with your next payout.`,
    }),
  );
  return { toast: input.decision === "release" ? "Released to the tutor" : `Refunded ${dollars(refundCents)}` };
}

export const volunteerDecisionSchema = z.enum(["count_hours", "no_hours"]);
export const directDecisionSchema = z.enum(["confirm_no_show", "close"]);

/**
 * Decides a directly paid No-show/Problem case. "Confirm no-show" refunds TierUp's $1 booking fee (FEATURE_SPEC §8
 * rule 6); "Close" ends the case. TierUp never handles the direct payment itself.
 */
export async function decideDirectCase(actor: Actor, sessionId: string, raw: z.input<typeof directDecisionSchema>, now = new Date()) {
  assertSafety(actor);
  const decision = directDecisionSchema.parse(raw);
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId } });
  if (!s || s.path !== "independent" || s.payMethod !== "direct") throw new UserError("That isn't a directly paid session.");
  await db.$transaction(async (tx) => {
    const { count } = await tx.tutoringSession.updateMany({ where: { id: s.id, caseDecidedAt: null }, data: { caseDecidedAt: now } });
    if (count === 0) throw new UserError("This case was already decided.");
    await tx.report.updateMany({
      where: { sessionId: s.id, path: "independent", status: "new" },
      data: { status: "dismissed", handledById: actor.id, actions: { push: decision } },
    });
  });
  const refunded = decision === "confirm_no_show" && (await refundBookingFee(s, "no-show"));
  return { toast: decision === "confirm_no_show" ? (refunded ? "No-show confirmed. The booking fee is being refunded." : "No-show confirmed.") : "Case closed" };
}

/** Trust & Safety refunds a direct booking's $1 fee (for example after a "Payment details shared in chat" report). */
export async function refundFeeFromSafety(actor: Actor, sessionId: string) {
  assertSafety(actor);
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId } });
  if (!s || s.path !== "independent" || s.payMethod !== "direct") throw new UserError("That isn't a directly paid session.");
  if (!(await refundBookingFee(s, "safety"))) throw new UserError("There's no booking fee left to refund.");
  return { toast: "The booking fee is being refunded." };
}

/**
 * Decides a volunteer No-show/Problem case. "Count the hours" (for example, the learner tapped No-show by
 * mistake) adds the session to the tutor's volunteer log, once; "No hours" closes the case.
 */
export async function decideVolunteerCase(actor: Actor, sessionId: string, raw: z.input<typeof volunteerDecisionSchema>, now = new Date()) {
  assertSafety(actor);
  const decision = volunteerDecisionSchema.parse(raw);
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId } });
  if (!s || s.path !== "independent" || s.sessionType !== "volunteer") throw new UserError("That isn't a volunteer session.");
  const counted = await db.$transaction(async (tx) => {
    const { count } = await tx.tutoringSession.updateMany({
      where: { id: s.id, caseDecidedAt: null },
      data: { caseDecidedAt: now, ...(decision === "count_hours" ? { status: "completed" as const } : {}) },
    });
    if (count === 0) throw new UserError("This case was already decided.");
    await tx.report.updateMany({
      where: { sessionId: s.id, path: "independent", status: "new" },
      data: { status: "dismissed", handledById: actor.id, actions: { push: decision } },
    });
    return decision === "count_hours" && (await addVolunteerHours(tx, s, "trust_safety", now));
  });
  if (counted) await notifyVolunteerHours(s.id);
  return { toast: decision === "count_hours" ? "Added to the tutor's volunteer log" : "Closed with no hours" };
}

// ─── Reports ────────────────────────────────────────────────────────────────

/** Independent-path reports, newest unresolved first. */
export async function safetyReports(actor: Actor) {
  assertSafety(actor);
  const reports = await db.report.findMany({
    where: { path: "independent" },
    include: {
      reporter: { select: { name: true } },
      againstUser: {
        select: { id: true, name: true, roles: true, tutorStatus: true, tutorProfiles: { where: { path: "independent" } }, payInstructions: { select: { removedAt: true } } },
      },
      message: true,
      session: { include: { subject: true } },
      review: true,
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return reports
    .sort((a, b) => Number(b.status === "new") - Number(a.status === "new"))
    .map((r) => ({
      id: r.id,
      number: r.number,
      reason: r.reason,
      automatic: r.automatic,
      status: r.status,
      actions: r.actions,
      reporter: r.reporter ? displayName(r.reporter.name) : null,
      against: r.againstUser
        ? {
            id: r.againstUser.id,
            name: displayName(r.againstUser.name),
            tutor: r.againstUser.roles.includes("tutor"),
            paused: !!r.againstUser.tutorStatus?.pausedIndependent,
            hasProfile: r.againstUser.tutorProfiles.length > 0,
            profileHidden: !!r.againstUser.tutorProfiles[0]?.hiddenAt,
            /** Direct-payment instructions on file that T&S can remove. */
            hasInstructions: !!r.againstUser.payInstructions && !r.againstUser.payInstructions.removedAt,
          }
        : null,
      /** The reported session's $1 booking fee can still be refunded (a direct booking). */
      feeRefundable: r.session?.payMethod === "direct" && r.session.bookingFeeStatus === "paid" ? r.session.id : null,
      // What was actually sent, including any removed contact details.
      message: r.message ? (r.message.originalBody ?? r.message.body) : null,
      threadId: r.threadId,
      subject: r.session?.subject.name ?? null,
      createdAt: r.createdAt,
      /** A reported review: the reviewer label (never the name), the shown text and the original. */
      review: reviewForModerators(r.review),
    }));
}

/** Hides a reported review's comment, the whole review or the tutor's reply, or restores it (independent reviews only). */
export async function moderateReviewFromSafety(actor: Actor, id: string, raw: ReviewAction) {
  const action = reviewActionSchema.parse(raw);
  const report = await ownReport(actor, id);
  const review = report.reviewId ? await db.review.findUnique({ where: { id: report.reviewId } }) : null;
  if (!review || review.path !== "independent") throw new UserError("This report isn't about an independent review.");
  const result = await applyReviewAction(review.id, action);
  await db.report.update({ where: { id }, data: { handledById: actor.id, actions: { push: action } } });
  return result;
}

/** Removes the reported tutor's payment instructions (direct payment stops for new bookings until new ones are added). */
export async function removeInstructionsFromSafety(actor: Actor, id: string) {
  const report = await ownReport(actor, id);
  if (!report.againstUserId) throw new UserError("This report isn't about a tutor.");
  const r = await removePayInstructions(actor, report.againstUserId);
  await db.report.update({ where: { id }, data: { actions: { push: "remove_instructions" }, handledById: actor.id } });
  return r;
}

async function ownReport(actor: Actor, id: string) {
  assertSafety(actor);
  const report = await db.report.findFirst({ where: { id, path: "independent" }, include: { againstUser: true } });
  if (!report) throw new UserError("Report not found.");
  return report;
}

export async function dismissSafetyReport(actor: Actor, id: string) {
  await ownReport(actor, id);
  await db.report.update({ where: { id }, data: { status: "dismissed", handledById: actor.id, actions: { push: "dismissed" } } });
  return { toast: "Report dismissed" };
}

export async function warnFromSafety(actor: Actor, id: string) {
  const report = await ownReport(actor, id);
  if (!report.againstUser) throw new UserError("Nobody to warn on this report.");
  await db.report.update({ where: { id }, data: { status: "warned", handledById: actor.id, actions: { push: "warned" } } });
  await sendEmailSafely(safetyWarningEmail({ to: report.againstUser.email, name: displayName(report.againstUser.name), reason: report.reason }));
  return { toast: `${displayName(report.againstUser.name)} was warned` };
}

/**
 * Pauses the reported tutor on the independent path only (pauses are per path): hidden from learners
 * there, unpaid holds released, upcoming paid sessions cancelled with full refunds, and everyone told:
 * the tutor, each learner, and the parent who paid.
 */
export async function pauseFromSafety(actor: Actor, id: string, now = new Date()) {
  const report = await ownReport(actor, id);
  const tutor = report.againstUser;
  if (!tutor?.roles.includes("tutor")) throw new UserError("Only tutors can be paused.");
  await db.tutorStatus.upsert({ where: { tutorId: tutor.id }, create: { tutorId: tutor.id, pausedIndependent: true }, update: { pausedIndependent: true } });
  await db.report.update({ where: { id }, data: { status: "paused", handledById: actor.id, actions: { push: "paused" } } });

  // Bookings still waiting for payment: release them so nobody pays a paused tutor.
  const holds = await db.tutoringSession.findMany({
    where: { tutorId: tutor.id, path: "independent", status: "requested" },
    select: { id: true, paymentRef: true },
  });
  for (const h of holds) await releaseHold(h.id, h.paymentRef, "Tutor paused by TierUp");

  const upcoming = await db.tutoringSession.findMany({
    where: { tutorId: tutor.id, path: "independent", status: "confirmed", startsAt: { gt: now } },
    include: { subject: true, learner: { include: { consent: true } } },
  });
  for (const s of upcoming) {
    const { count } = await db.tutoringSession.updateMany({
      where: { id: s.id, status: "confirmed" },
      data: { status: "cancelled", cancelledAt: now, cancelReason: "Tutor paused by TierUp", ...(s.paymentStatus === "held" ? { paymentStatus: "refunded" } : {}) },
    });
    if (!count) continue;
    if (s.paymentStatus === "held" && s.paymentRef) {
      await (await getPayments()).refundCharge(s.paymentRef, { key: `pause-${s.id}` });
      const payer = isMinor(s.learner.birthDate) && s.learner.consent ? s.learner.consent.parentEmail : s.learner.email;
      await sendEmailSafely(
        paymentRefundedEmail({
          to: payer,
          subject: s.subject.name,
          when: whenText(s.startsAt, s.durationMin, s.learner.timeZone ?? DEFAULT_TZ),
          amount: dollars((s.priceCents ?? 0) + (s.serviceFeeCents ?? 0)),
          why: "Your tutor is no longer available, so the session was cancelled and refunded in full.",
        }),
      );
    }
    if (s.calendarEventId || s.meetSpaceName) {
      await (await getMeetProvider()).cancelMeeting({ calendarEventId: s.calendarEventId, spaceName: s.meetSpaceName }).catch(() => {});
    }
    await sendEmailSafely(
      sessionCancelledEmail({
        to: s.learner.email,
        byName: "TierUp",
        subject: s.subject.name,
        when: whenText(s.startsAt, s.durationMin, s.learner.timeZone ?? DEFAULT_TZ),
        reason: "The tutor is no longer available",
        url: `${appUrl()}/find?path=independent`,
        ...(s.paymentStatus === "held" ? { moneyNote: "The payment is refunded in full." } : {}),
      }),
    );
  }
  await sendEmailSafely(safetyPausedEmail({ to: tutor.email, name: displayName(tutor.name), cancelled: upcoming.length }));
  return { toast: `${displayName(tutor.name)} paused${upcoming.length ? ` · ${upcoming.length} session(s) cancelled and refunded` : ""}` };
}

export async function unpauseFromSafety(actor: Actor, id: string) {
  const report = await ownReport(actor, id);
  if (!report.againstUserId) throw new UserError("Nobody to unpause.");
  await db.tutorStatus.updateMany({ where: { tutorId: report.againstUserId }, data: { pausedIndependent: false } });
  await db.report.update({ where: { id }, data: { actions: { push: "unpaused" } } });
  return { toast: "Tutor unpaused" };
}

// ─── Hide a profile (SPEC §3: a report can hide a profile) ────────────────────

/** Hides the reported tutor's independent profile: unlisted until unhidden. Booked sessions stay on. */
export async function hideProfileFromSafety(actor: Actor, id: string, now = new Date()) {
  const report = await ownReport(actor, id);
  const tutor = report.againstUser;
  if (!tutor?.roles.includes("tutor")) throw new UserError("Only a tutor's profile can be hidden.");
  const { count } = await db.tutorProfile.updateMany({ where: { userId: tutor.id, path: "independent", hiddenAt: null }, data: { hiddenAt: now } });
  if (!count) throw new UserError("That profile is already hidden, or there isn't one.");
  await db.report.update({ where: { id }, data: { handledById: actor.id, actions: { push: "profile_hidden" } } });
  await sendEmailSafely(profileHiddenEmail({ to: tutor.email, name: displayName(tutor.name), hidden: true, by: "safety", url: `${appUrl()}/dashboard` }));
  return { toast: `${displayName(tutor.name)}'s profile is hidden` };
}

export async function unhideProfileFromSafety(actor: Actor, id: string) {
  const report = await ownReport(actor, id);
  const tutor = report.againstUser;
  if (!tutor) throw new UserError("Nobody to unhide.");
  const { count } = await db.tutorProfile.updateMany({ where: { userId: tutor.id, path: "independent", hiddenAt: { not: null } }, data: { hiddenAt: null } });
  if (!count) throw new UserError("That profile isn't hidden.");
  await db.report.update({ where: { id }, data: { actions: { push: "profile_unhidden" } } });
  await sendEmailSafely(profileHiddenEmail({ to: tutor.email, name: displayName(tutor.name), hidden: false, by: "safety", url: `${appUrl()}/dashboard` }));
  return { toast: `${displayName(tutor.name)}'s profile is visible again` };
}

// ─── ID checks (SPEC §6) ────────────────────────────────────────────────────

/**
 * Every independent tutor with their ID check and what else stands between them and being listed:
 * area, rate, payout set, Google connected (optional), and the status ("Verified · listed" or
 * "Verified · hidden until setup done", with what's missing).
 */
export async function idChecks(actor: Actor, now = new Date()) {
  assertSafety(actor);
  const tutors = await db.user.findMany({
    where: { roles: { has: "tutor" }, paths: { some: { role: "tutor", path: "independent" } } },
    include: { paths: true, independentTutor: true, consent: true, tutorStatus: true, tutorProfiles: true },
    orderBy: { createdAt: "desc" },
  });
  const rank = { pending: 0, failed: 1, verified: 2 } as const;
  return tutors
    .map((t) => {
      const p = t.independentTutor;
      const profile = t.tutorProfiles.find((x) => x.path === "independent");
      const missing = [
        !profile || profile.completeness < 100 ? "profile" : null,
        profile?.hiddenAt ? "profile hidden" : null,

        isMinor(t.birthDate, now) && t.consent?.status !== "approved" ? "parent consent" : null,
        t.tutorStatus?.pausedIndependent ? "paused" : null,
      ].filter((x): x is string => !!x);
      const status = p?.idVerificationStatus ?? "pending";
      return {
        id: t.id,
        name: profile?.displayName ?? displayName(t.name),
        area: profile?.locationText ?? null,
        /** FEATURE_SPEC §5 "Offers": "Volunteer", "Volunteer + paid (direct)", "Paid (direct + Stripe)"… */
        offers: offersText(p),
        rateCents: p?.paidOn ? (p.baseRateCents ?? null) : null,
        /** "Stripe (optional)": not used, setting up, or ready. Never affects listing. */
        stripe: !p?.paidOn || !p.payStripeOn ? ("not_used" as const) : stripeStatus(p) === "ready" ? ("ready" as const) : ("setting_up" as const),
        googleConnected: !!p?.googleConnected || !!p?.googleAccountEmail,
        idStatus: status,
        idStarted: !!p?.idVerificationRef,
        listed: isIndependentListed(t, now),
        missing,
      };
    })
    .sort((a, b) => rank[a.idStatus] - rank[b.idStatus] || a.name.localeCompare(b.name));
}

/** Approve a new independent tutor, or ask them to update their profile (decided 2026-12-02: by hand, no Stripe Identity). */
export async function decideIdCheck(actor: Actor, tutorId: string, decision: "verify" | "reject") {
  assertSafety(actor);
  const profile = await db.independentTutorProfile.findUnique({ where: { tutorId }, include: { tutor: true } });
  if (!profile) throw new UserError("That tutor hasn't set up the independent path.");
  const status = decision === "verify" ? "verified" : "failed";
  if (profile.idVerificationStatus === status) throw new UserError(decision === "verify" ? "Already approved." : "Already not approved.");
  await db.independentTutorProfile.update({ where: { tutorId }, data: { idVerificationStatus: status } });
  const name = displayName(profile.tutor.name);
  if (decision === "reject") {
    await sendEmailSafely(setupProblemEmail({ to: profile.tutor.email, problem: "id", url: `${appUrl()}/dashboard/profile` }));
    return { toast: `${name} wasn't approved. They've been asked to update their profile.` };
  }
  await sendEmailSafely(tutorApprovedEmail({ to: profile.tutor.email, name, url: `${appUrl()}/dashboard` }));
  return { toast: `${name} is approved` };
}

// ─── Session log ────────────────────────────────────────────────────────────

export async function safetySessionLog(actor: Actor, limit = 100) {
  assertSafety(actor);
  const sessions = await db.tutoringSession.findMany({
    where: { path: "independent", status: { not: "requested" } },
    include: { tutor: { select: { name: true } }, learner: { select: { name: true } }, subject: true, attendance: true },
    orderBy: { startsAt: "desc" },
    take: limit,
  });
  return sessions.map((s) => ({
    /** The library, or the Meet (SPEC §6: "Session log, with Meet link or library"). */
    where: s.format === "online" ? "Google Meet" : (s.location ?? "Library"),
    checkIn: checkInState(s, null, DEFAULT_TZ),
    id: s.id,
    threadId: s.threadId,
    when: whenText(s.startsAt, s.durationMin, DEFAULT_TZ),
    tutor: displayName(s.tutor.name),
    learner: displayName(s.learner.name),
    subject: s.subject.name,
    status: s.status,
    paymentStatus: s.paymentStatus,
    /** "Free · volunteer" in place of the payment. */
    volunteer: s.sessionType === "volunteer",
    /** "Direct $18.00 · $1 fee". */
    direct: s.payMethod === "direct" ? { priceCents: s.priceCents ?? 0, feeCents: s.bookingFeeCents ?? 0, feeStatus: s.bookingFeeStatus } : null,
    /** A free or direct session the learner cancelled under 24 h before (counts against their reliability). */
    lateCancelByLearner:
      (s.sessionType === "volunteer" || s.payMethod === "direct") && s.status === "cancelled" && s.cancelledById === s.learnerId && isLateCancel(s),
    totalCents: (s.priceCents ?? 0) + (s.serviceFeeCents ?? 0),
    meetUrl: s.meetUrl,
    attended: s.attendance.length,
  }));
}

/** "Volunteer", "Volunteer + paid (direct)", "Paid (direct + Stripe)", … */
function offersText(p: { volunteerOn: boolean; paidOn: boolean; payDirectOn: boolean; payStripeOn: boolean } | null): string {
  if (!p) return "—";
  // With Stripe payouts off (decided 2026-12-02), paid means paid directly between families.
  const ways = [p.payDirectOn ? "direct" : null, p.payStripeOn && stripeConnectEnabled() ? "Stripe" : null].filter(Boolean).join(" + ");
  if (!p.paidOn) return "Volunteer";
  return `${p.volunteerOn ? "Volunteer + paid" : "Paid"}${ways ? ` (${ways})` : ""}`;
}

// ─── Alerts ─────────────────────────────────────────────────────────────────

/** Job: new independent-path reports are emailed to the Trust & Safety team. */
export async function alertSafetyTeam(now = new Date()) {
  const reports = await db.report.findMany({ where: { path: "independent", staffNotifiedAt: null }, include: { againstUser: { select: { name: true } } } });
  if (!reports.length) return { alerted: 0 };
  const team = await db.user.findMany({ where: { roles: { has: "trust_safety" } }, select: { email: true } });
  let alerted = 0;
  for (const r of reports) {
    const { count } = await db.report.updateMany({ where: { id: r.id, staffNotifiedAt: null }, data: { staffNotifiedAt: now } });
    if (!count) continue;
    for (const m of team) {
      await sendEmailSafely(
        safetyReportAlertEmail({ to: m.email, number: r.number, reason: r.reason, against: r.againstUser ? displayName(r.againstUser.name) : null, url: `${appUrl()}/safety?tab=reports` }),
      );
    }
    alerted++;
  }
  return { alerted };
}
