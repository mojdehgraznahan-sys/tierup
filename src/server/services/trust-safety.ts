import "server-only";
import type { Role } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import { disputeDecisionEmail, paymentRefundedEmail, safetyPausedEmail, safetyReportAlertEmail, safetyWarningEmail } from "@/server/email/templates";
import { getMeetProvider } from "@/server/integrations/meet";
import { getPayments } from "@/server/integrations/payments";
import { isAdminEmail } from "@/server/policies/admin";
import { dollars, isMinor, tutorShareCents } from "@/server/policies/independent";
import { whenText } from "@/server/services/independent-sessions";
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

/** Paid sessions on hold after "No-show" or "Problem", oldest first. */
export async function reviewQueue(actor: Actor) {
  assertSafety(actor);
  const sessions = await db.tutoringSession.findMany({
    where: { path: "independent", paymentStatus: "disputed" },
    include: reviewInclude,
    orderBy: { startsAt: "asc" },
  });
  return sessions.map((s) => ({
    id: s.id,
    threadId: s.threadId,
    learner: displayName(s.learner.name),
    tutor: displayName(s.tutor.name),
    subject: s.subject.name,
    when: whenText(s.startsAt, s.durationMin, DEFAULT_TZ),
    learnerSaid: s.confirmation === "no_show" ? "No-show" : "Problem",
    comment: s.review?.comment ?? null,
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

// ─── Reports ────────────────────────────────────────────────────────────────

/** Independent-path reports, newest unresolved first. */
export async function safetyReports(actor: Actor) {
  assertSafety(actor);
  const reports = await db.report.findMany({
    where: { path: "independent" },
    include: {
      reporter: { select: { name: true } },
      againstUser: { select: { id: true, name: true, roles: true, tutorStatus: true } },
      message: true,
      session: { include: { subject: true } },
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
      against: r.againstUser ? { id: r.againstUser.id, name: displayName(r.againstUser.name), tutor: r.againstUser.roles.includes("tutor"), paused: !!r.againstUser.tutorStatus?.paused } : null,
      // What was actually sent, including any removed contact details.
      message: r.message ? (r.message.originalBody ?? r.message.body) : null,
      threadId: r.threadId,
      subject: r.session?.subject.name ?? null,
      createdAt: r.createdAt,
    }));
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
 * Pauses the reported tutor: hidden from learners, and their upcoming independent sessions are
 * cancelled with full refunds.
 */
export async function pauseFromSafety(actor: Actor, id: string, now = new Date()) {
  const report = await ownReport(actor, id);
  const tutor = report.againstUser;
  if (!tutor?.roles.includes("tutor")) throw new UserError("Only tutors can be paused.");
  await db.tutorStatus.upsert({ where: { tutorId: tutor.id }, create: { tutorId: tutor.id, paused: true }, update: { paused: true } });
  await db.report.update({ where: { id }, data: { status: "paused", handledById: actor.id, actions: { push: "paused" } } });

  const upcoming = await db.tutoringSession.findMany({
    where: { tutorId: tutor.id, path: "independent", status: "confirmed", startsAt: { gt: now } },
    include: { subject: true, learner: { include: { consent: true } } },
  });
  const payments = await getPayments();
  for (const s of upcoming) {
    const { count } = await db.tutoringSession.updateMany({
      where: { id: s.id, status: "confirmed" },
      data: { status: "cancelled", cancelledAt: now, cancelReason: "Tutor paused by TierUp", ...(s.paymentStatus === "held" ? { paymentStatus: "refunded" } : {}) },
    });
    if (!count) continue;
    if (s.paymentStatus === "held" && s.paymentRef) {
      await payments.refundCharge(s.paymentRef, { key: `pause-${s.id}` });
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
  }
  await sendEmailSafely(safetyPausedEmail({ to: tutor.email, name: displayName(tutor.name), cancelled: upcoming.length }));
  return { toast: `${displayName(tutor.name)} paused${upcoming.length ? ` · ${upcoming.length} session(s) cancelled and refunded` : ""}` };
}

export async function unpauseFromSafety(actor: Actor, id: string) {
  const report = await ownReport(actor, id);
  if (!report.againstUserId) throw new UserError("Nobody to unpause.");
  await db.tutorStatus.updateMany({ where: { tutorId: report.againstUserId }, data: { paused: false } });
  await db.report.update({ where: { id }, data: { actions: { push: "unpaused" } } });
  return { toast: "Tutor unpaused" };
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
    id: s.id,
    threadId: s.threadId,
    when: whenText(s.startsAt, s.durationMin, DEFAULT_TZ),
    tutor: displayName(s.tutor.name),
    learner: displayName(s.learner.name),
    subject: s.subject.name,
    status: s.status,
    paymentStatus: s.paymentStatus,
    totalCents: (s.priceCents ?? 0) + (s.serviceFeeCents ?? 0),
    meetUrl: s.meetUrl,
    attended: s.attendance.length,
  }));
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
