import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import { confirmSessionEmail, paidBookingEmail, paymentRefundedEmail, sessionCancelledEmail } from "@/server/email/templates";
import { getMeetProvider } from "@/server/integrations/meet";
import { getPayments } from "@/server/integrations/payments";
import { dollars, isMinor, tutorShareCents } from "@/server/policies/independent";
import { DEFAULT_TZ } from "@/lib/windows";
import { displayName } from "@/lib/names";
import { directionsUrl } from "@/lib/places";

// After an independent session is paid (screens 2i, 2l): the Meet, confirmation and money release,
// cancellations and refunds. Money moves like this (separate charges and transfers):
//   paid → paymentStatus "held"  (in TierUp's Stripe balance)
//   confirmed (or auto after 48 h) → "captured" (released: owed to the tutor, paid out by the payout job)
//   no-show / problem → "disputed" (Trust & Safety refunds or releases)
//   refunded → "refunded"

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";
const HOUR = 3600000;
/** Cancel this far ahead (or more) for a full refund. */
export const FREE_CANCEL_HOURS = 24;
/** First session with a tutor: "Not a fit" within this many minutes of the start refunds it. */
export const NOT_A_FIT_MINUTES = 15;
/** No answer this long after the end confirms the session automatically. */
export const AUTO_CONFIRM_HOURS = 48;
export const MAX_MEET_ATTEMPTS = 3;

const include = { subject: true, tutor: { include: { independentTutor: true } }, learner: { include: { consent: true } }, publicPlace: true } as const;
type Session = Prisma.TutoringSessionGetPayload<{ include: typeof include }>;

const total = (s: { priceCents: number | null; serviceFeeCents: number | null }) => (s.priceCents ?? 0) + (s.serviceFeeCents ?? 0);
const tutorShare = tutorShareCents;

export function whenText(startsAt: Date, durationMin: number, tz: string) {
  const end = new Date(startsAt.getTime() + durationMin * 60000);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(startsAt).replace(",", "");
  const t = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d).replace(" ", "").toLowerCase();
  return `${day} · ${t(startsAt)}–${t(end)}`;
}

/** Who pays (and gets refunds and receipts): the parent for under-18 learners. */
function payerEmail(s: Session) {
  return isMinor(s.learner.birthDate) && s.learner.consent ? s.learner.consent.parentEmail : s.learner.email;
}

async function refund(s: Session, key: string, why: string) {
  if (!s.paymentRef) return;
  await (await getPayments()).refundCharge(s.paymentRef, { key: `${key}-${s.id}` });
  await sendEmailSafely(
    paymentRefundedEmail({
      to: payerEmail(s),
      subject: s.subject.name,
      when: whenText(s.startsAt, s.durationMin, s.learner.timeZone ?? DEFAULT_TZ),
      amount: dollars(total(s)),
      why,
    }),
  );
}

async function cancelMeet(s: Session) {
  if (!s.calendarEventId && !s.meetSpaceName) return;
  try {
    await (await getMeetProvider()).cancelMeeting({ calendarEventId: s.calendarEventId, spaceName: s.meetSpaceName, organizer: s.meetOrganizer });
  } catch (err) {
    console.error(`Couldn't cancel the calendar event for session ${s.id}`, err);
  }
}

// ─── After payment ──────────────────────────────────────────────────────────

/**
 * Runs once, when a payment first lands (syncPayment's compare-and-set). Online: create the Meet, which
 * sends the booked emails. Library: there's no Meet (rule 5), so the booked emails go out now.
 */
export async function afterPayment(sessionId: string) {
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, include });
  if (!s || s.path !== "independent" || s.status !== "confirmed") return;
  if (s.format === "online") await ensureMeet(sessionId);
  else await sendBookedEmails(s, null);
}

/**
 * Creates the one-time Meet once payment succeeded (never before). requestId = session ID, so a
 * retry never makes a second meeting. After MAX_MEET_ATTEMPTS failures the learner is refunded.
 */
export async function ensureMeet(sessionId: string, now = new Date()) {
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, include });
  if (!s || s.path !== "independent" || s.status !== "confirmed" || s.meetUrl) return s?.meetUrl ?? null;
  // Rule 5: only paid, online sessions get a Meet. Library sessions never do.
  if (s.paymentStatus !== "held" || s.format !== "online") return null;

  const tutorName = displayName(s.tutor.name);
  const learnerName = displayName(s.learner.name);
  const profile = s.tutor.independentTutor;
  // The tutor's Google email gets the calendar invite when they asked for it.
  const tutorEmail = profile?.addToCalendar && profile.googleAccountEmail ? profile.googleAccountEmail : s.tutor.email;
  try {
    const meeting = await (await getMeetProvider()).createMeeting({
      sessionId: s.id,
      summary: `TierUp: ${s.subject.name} with ${tutorName}`,
      description: "One-time paid TierUp session. This Meet link only works for this session and expires when it ends.",
      startsAt: s.startsAt,
      durationMin: s.durationMin,
      attendees: [
        { email: s.learner.email, name: learnerName },
        { email: tutorEmail, name: tutorName },
      ],
    });
    const { count } = await db.tutoringSession.updateMany({
      where: { id: s.id, meetUrl: null },
      data: { meetUrl: meeting.meetUrl, calendarEventId: meeting.calendarEventId, meetSpaceName: meeting.spaceName, meetAttempts: { increment: 1 } },
    });
    if (count) await sendBookedEmails(s, meeting.meetUrl);
    return meeting.meetUrl;
  } catch (err) {
    console.error(`Meet creation failed for paid session ${s.id}`, err);
    const updated = await db.tutoringSession.update({ where: { id: s.id }, data: { meetAttempts: { increment: 1 } } });
    if (updated.meetAttempts >= MAX_MEET_ATTEMPTS || s.startsAt.getTime() - now.getTime() < 30 * 60000) {
      const { count } = await db.tutoringSession.updateMany({
        where: { id: s.id, status: "confirmed", meetUrl: null },
        data: { status: "cancelled", cancelledAt: now, cancelReason: "We couldn't create the Google Meet", paymentStatus: "refunded" },
      });
      if (count) {
        await refund(s, "no-meet", "We couldn't set up the Google Meet for this session, so it was cancelled and your payment refunded in full. Sorry about that.");
        await sendEmailSafely(
          sessionCancelledEmail({ to: s.tutor.email, byName: "TierUp", subject: s.subject.name, when: whenText(s.startsAt, s.durationMin, s.tutor.timeZone ?? DEFAULT_TZ), reason: "We couldn't create the Google Meet", url: `${appUrl()}/dashboard` }),
        );
      }
    }
    return null;
  }
}

async function sendBookedEmails(s: Session, meetUrl: string | null) {
  const url = `${appUrl()}/sessions/${s.threadId}`;
  const tutorName = displayName(s.tutor.name);
  const learnerName = displayName(s.learner.name);
  const place = s.publicPlace ? { name: s.publicPlace.name, directionsUrl: directionsUrl(s.publicPlace) } : null;
  const base = { subject: s.subject.name, durationMin: s.durationMin, meetUrl, place, url };
  const learnerWhen = whenText(s.startsAt, s.durationMin, s.learner.timeZone ?? DEFAULT_TZ);
  await sendEmailSafely(paidBookingEmail({ ...base, to: s.learner.email, audience: "learner", otherName: tutorName, when: learnerWhen, amount: dollars(total(s)) }));
  await sendEmailSafely(
    paidBookingEmail({ ...base, to: s.tutor.email, audience: "tutor", otherName: learnerName, when: whenText(s.startsAt, s.durationMin, s.tutor.timeZone ?? DEFAULT_TZ), amount: dollars(tutorShare(s)) }),
  );
  const payer = payerEmail(s);
  if (payer !== s.learner.email) {
    await sendEmailSafely(paidBookingEmail({ ...base, to: payer, audience: "parent", otherName: tutorName, studentName: learnerName, when: learnerWhen, amount: dollars(total(s)) }));
  }
}

/** Job: paid sessions still waiting for their Meet (a failed first try) get another attempt. */
export async function retryMeets(now = new Date()) {
  const waiting = await db.tutoringSession.findMany({
    where: { path: "independent", format: "online", status: "confirmed", paymentStatus: "held", meetUrl: null, startsAt: { gt: now } },
    select: { id: true },
  });
  for (const w of waiting) await ensureMeet(w.id, now);
  return { tried: waiting.length };
}

// ─── Confirmation (2l) ──────────────────────────────────────────────────────

/**
 * The learner's answer after an independent session. "It happened" releases the tutor's share;
 * "No-show" or "Problem" holds it and opens a refund review for Trust & Safety.
 * Runs inside the review transaction (lifecycle.completeAndReview).
 */
export async function settleIndependentReview(tx: Prisma.TransactionClient, sessionId: string, happened: "yes" | "cut_short" | "no_show", now: Date) {
  const released = happened === "yes";
  await tx.tutoringSession.updateMany({
    where: { id: sessionId, path: "independent", paymentStatus: "held" },
    data: {
      confirmation: happened === "yes" ? "happened" : happened === "no_show" ? "no_show" : "problem",
      confirmedAt: now,
      paymentStatus: released ? "captured" : "disputed",
    },
  });
}

/**
 * Job: "How did it go?" emails to the learner when a session ends, and again 24 h later. Paid sessions
 * (confirming releases the payment) and school sessions (confirming sends the tutor's hours to the teacher).
 * Only sessions from the last week, so turning this on doesn't email about old school sessions.
 */
export async function confirmNudges(now = new Date()) {
  const due = await db.tutoringSession.findMany({
    where: {
      status: "confirmed",
      review: { is: null },
      confirmNudges: { lt: 2 },
      startsAt: { gt: new Date(now.getTime() - 7 * 24 * HOUR) },
      OR: [{ path: "independent", paymentStatus: "held" }, { path: "school" }],
    },
    include: { subject: true, tutor: { select: { name: true } }, learner: { select: { email: true } } },
  });
  let sent = 0;
  for (const s of due) {
    const end = s.startsAt.getTime() + s.durationMin * 60000;
    const at = s.confirmNudges === 0 ? end : end + 24 * HOUR;
    if (now.getTime() < at) continue;
    const { count } = await db.tutoringSession.updateMany({ where: { id: s.id, confirmNudges: s.confirmNudges }, data: { confirmNudges: { increment: 1 } } });
    if (!count) continue;
    await sendEmailSafely(
      confirmSessionEmail({
        to: s.learner.email,
        tutorName: displayName(s.tutor.name),
        subject: s.subject.name,
        reminder: s.confirmNudges > 0,
        url: `${appUrl()}/sessions/${s.threadId}?wrapup=1`,
        school: s.path === "school",
      }),
    );
    sent++;
  }
  return { sent };
}

/** Job: no answer 48 h after the end confirms the session ("auto") and releases the tutor's share. */
export async function autoConfirm(now = new Date()) {
  const due = await db.tutoringSession.findMany({
    where: { path: "independent", status: "confirmed", paymentStatus: "held", review: { is: null } },
    select: { id: true, startsAt: true, durationMin: true },
  });
  let confirmed = 0;
  for (const s of due) {
    if (s.startsAt.getTime() + s.durationMin * 60000 + AUTO_CONFIRM_HOURS * HOUR > now.getTime()) continue;
    const { count } = await db.tutoringSession.updateMany({
      where: { id: s.id, status: "confirmed", paymentStatus: "held" },
      data: { status: "completed", confirmation: "auto", confirmedAt: now, paymentStatus: "captured" },
    });
    confirmed += count;
  }
  return { confirmed };
}

// ─── Cancellation and refunds ───────────────────────────────────────────────

/**
 * Cancelling a paid session (before it starts). The tutor cancelling always refunds in full; the
 * learner gets a full refund up to 24 h before, and after that the tutor is still paid.
 */
export async function cancelIndependent(userId: string, sessionId: string, reason: string | null, now = new Date()) {
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, include });
  if (!s || s.path !== "independent" || (s.learnerId !== userId && s.tutorId !== userId)) throw new UserError("You can only cancel your own sessions.");
  if (s.status !== "confirmed") throw new UserError("This session can't be cancelled anymore.");
  if (s.startsAt <= now) throw new UserError("This session has already started.");

  const byTutor = userId === s.tutorId;
  const refundIt = byTutor || s.startsAt.getTime() - now.getTime() >= FREE_CANCEL_HOURS * HOUR;
  const { count } = await db.tutoringSession.updateMany({
    where: { id: s.id, status: "confirmed" },
    data: {
      status: "cancelled",
      cancelledAt: now,
      cancelledById: userId,
      cancelReason: reason,
      // Refunded, or (a learner's late cancellation) the tutor's share is released.
      ...(s.paymentStatus === "held" ? { paymentStatus: refundIt ? "refunded" : "captured" } : {}),
    },
  });
  if (count === 0) throw new UserError("This session can't be cancelled anymore.");
  await cancelMeet(s);
  if (refundIt && s.paymentStatus === "held") {
    await refund(s, "cancel", byTutor ? `${displayName(s.tutor.name)} cancelled, so you get a full refund.` : "You cancelled more than 24 hours ahead, so you get a full refund.");
  }

  const byName = displayName(byTutor ? s.tutor.name : s.learner.name);
  const other = byTutor ? s.learner : s.tutor;
  const moneyNote = refundIt
    ? byTutor
      ? "The learner gets a full refund."
      : "The learner cancelled more than 24 hours ahead, so they get a full refund."
    : "The learner cancelled less than 24 hours ahead, so you're still paid for this session.";
  await sendEmailSafely(
    sessionCancelledEmail({
      to: other.email,
      byName,
      subject: s.subject.name,
      when: whenText(s.startsAt, s.durationMin, other.timeZone ?? DEFAULT_TZ),
      reason,
      url: `${appUrl()}/sessions/${s.threadId}`,
      ...(byTutor ? {} : { moneyNote }),
    }),
  );
  return {
    toast: refundIt ? "Session cancelled. The payment is being refunded." : "Session cancelled. Cancelling within 24 hours isn't refunded.",
  };
}

/** The learner's first independent session with this tutor (no earlier one that went ahead). */
export async function isFirstWithTutor(s: { id: string; learnerId: string; tutorId: string; startsAt: Date }) {
  const earlier = await db.tutoringSession.count({
    where: {
      id: { not: s.id },
      learnerId: s.learnerId,
      tutorId: s.tutorId,
      path: "independent",
      startsAt: { lt: s.startsAt },
      status: { in: ["confirmed", "completed"] },
    },
  });
  return earlier === 0;
}

/** "Not a fit": during the first 15 minutes of a first session, the learner ends it for a full refund. */
export async function notAFit(learnerId: string, sessionId: string, now = new Date()) {
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, include });
  if (!s || s.path !== "independent" || s.learnerId !== learnerId) throw new UserError("You can only do this for your own sessions.");
  if (s.status !== "confirmed" || s.paymentStatus !== "held") throw new UserError("This session can't be refunded this way.");
  const sinceStart = now.getTime() - s.startsAt.getTime();
  if (sinceStart < 0 || sinceStart > NOT_A_FIT_MINUTES * 60000) throw new UserError(`"Not a fit" is only available in the first ${NOT_A_FIT_MINUTES} minutes.`);
  if (!(await isFirstWithTutor(s))) throw new UserError(`"Not a fit" is only for a first session with a tutor.`);

  const { count } = await db.tutoringSession.updateMany({
    where: { id: s.id, status: "confirmed", paymentStatus: "held" },
    data: { status: "cancelled", cancelledAt: now, cancelledById: learnerId, cancelReason: "Not a fit (first 15 minutes)", confirmation: "problem", paymentStatus: "refunded" },
  });
  if (count === 0) throw new UserError("This session can't be refunded this way.");
  await cancelMeet(s);
  await refund(s, "not-a-fit", "You ended your first session within 15 minutes because it wasn't a fit, so you get a full refund.");
  await sendEmailSafely(
    sessionCancelledEmail({
      to: s.tutor.email,
      byName: displayName(s.learner.name),
      subject: s.subject.name,
      when: whenText(s.startsAt, s.durationMin, s.tutor.timeZone ?? DEFAULT_TZ),
      reason: "Not a fit (first 15 minutes)",
      url: `${appUrl()}/sessions/${s.threadId}`,
      moneyNote: "A first session ended in its first 15 minutes is refunded to the learner, so there's no payout for it.",
    }),
  );
  return { toast: "Refunded in full. You can find another tutor any time." };
}

// ─── The booked view (2i) ───────────────────────────────────────────────────

/** "Add to Google Calendar" for the learner (the tutor gets a real invite). */
export function googleCalendarUrl(opts: { title: string; startsAt: Date; durationMin: number; meetUrl: string }) {
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const end = new Date(opts.startsAt.getTime() + opts.durationMin * 60000);
  const q = new URLSearchParams({ action: "TEMPLATE", text: opts.title, dates: `${fmt(opts.startsAt)}/${fmt(end)}`, details: `Google Meet: ${opts.meetUrl}`, location: opts.meetUrl });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

export async function receiptUrl(sessionId: string) {
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, select: { paymentRef: true } });
  if (!s?.paymentRef) return null;
  try {
    return await (await getPayments()).receiptUrl(s.paymentRef);
  } catch {
    return null;
  }
}
