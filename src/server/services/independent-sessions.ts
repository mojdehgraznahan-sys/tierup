import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import { confirmSessionEmail, paidBookingEmail, paymentRefundedEmail, sessionCancelledEmail, volunteerHoursAddedEmail } from "@/server/email/templates";
import { getMeetProvider } from "@/server/integrations/meet";
import { getPayments } from "@/server/integrations/payments";
import { attendanceProves, dollars, isMinor, tutorShareCents } from "@/server/policies/independent";
import { readPayInstructions } from "@/server/services/pay-instructions";
import { DEFAULT_TZ } from "@/lib/windows";
import { displayName } from "@/lib/names";
import { directionsUrl } from "@/lib/places";

// After an independent session is booked (screens 2i, 2l): the Meet, confirmation and money release or
// volunteer hours, cancellations and refunds. Three kinds of independent session (sessionType / payMethod):
// - volunteer: no money; paymentStatus stays "none", and a confirmation adds a VolunteerHourEntry;
// - paid directly: the family pays the tutor's family; TierUp only has its $1 booking fee (bookingFeeStatus),
//   and paymentStatus stays "none", so no payout ever comes from it;
// - paid through TierUp (Stripe):
// Paid money moves like this (separate charges and transfers):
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

/** Refunds TierUp's $1 booking fee on a direct booking (cancelled 24 h+ ahead, by the tutor, or a confirmed no-show). */
export async function refundBookingFee(s: { id: string; bookingFeeRef: string | null; bookingFeeCents: number | null; bookingFeeStatus: string }, key: string) {
  if (!s.bookingFeeRef || s.bookingFeeStatus !== "paid") return false;
  const { count } = await db.tutoringSession.updateMany({ where: { id: s.id, bookingFeeStatus: "paid" }, data: { bookingFeeStatus: "refunded" } });
  if (!count) return false;
  await (await getPayments()).refundCharge(s.bookingFeeRef, { key: `${key}-${s.id}` });
  return true;
}

async function cancelMeet(s: Session) {
  if (!s.calendarEventId && !s.meetSpaceName) return;
  try {
    await (await getMeetProvider()).cancelMeeting({ calendarEventId: s.calendarEventId, spaceName: s.meetSpaceName, organizer: s.meetOrganizer });
  } catch (err) {
    console.error(`Couldn't cancel the calendar event for session ${s.id}`, err);
  }
}

// ─── After booking ──────────────────────────────────────────────────────────

/**
 * A confirmed session that may have its Meet: volunteer and direct ones (a direct booking is only confirmed once its fee
 * is paid, or with no fee once it's booked or the parent approved), and a Stripe one once paid.
 */
const readyForMeet = (s: { sessionType: string; payMethod: string; paymentStatus: string }) =>
  s.sessionType === "volunteer" || s.payMethod === "direct" || s.paymentStatus === "held";

/**
 * Runs once a session is confirmed: at booking for volunteer sessions, when the payment first lands for paid
 * ones (syncPayment's compare-and-set). Online: create the Meet, which sends the booked emails. Library:
 * there's no Meet (rule 5), so the booked emails go out now.
 */
export async function afterBooking(sessionId: string) {
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, include });
  if (!s || s.path !== "independent" || s.status !== "confirmed") return;
  if (s.format === "online") await ensureMeet(sessionId);
  else await sendBookedEmails(s, null);
}
export const afterPayment = afterBooking;

/**
 * Creates the one-time Meet: at booking for a volunteer session, after payment for a paid one (never
 * before). requestId = session ID, so a retry never makes a second meeting. After MAX_MEET_ATTEMPTS
 * failures the session is cancelled (and a paid learner refunded).
 */
export async function ensureMeet(sessionId: string, now = new Date()) {
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, include });
  if (!s || s.path !== "independent" || s.status !== "confirmed" || s.meetUrl) return s?.meetUrl ?? null;
  // Rule 5: only online sessions get a Meet, and a paid one only once it's paid. Library sessions never do.
  if (!readyForMeet(s) || s.format !== "online") return null;
  const volunteer = s.sessionType === "volunteer";
  const direct = s.payMethod === "direct";

  const tutorName = displayName(s.tutor.name);
  const learnerName = displayName(s.learner.name);
  const profile = s.tutor.independentTutor;
  // The tutor's Google email gets the calendar invite when they asked for it.
  const tutorEmail = profile?.addToCalendar && profile.googleAccountEmail ? profile.googleAccountEmail : s.tutor.email;
  try {
    const meeting = await (await getMeetProvider()).createMeeting({
      sessionId: s.id,
      summary: `TierUp: ${s.subject.name} with ${tutorName}`,
      description: `One-time ${volunteer ? "free (volunteer)" : "paid"} TierUp session. This Meet link only works for this session and expires when it ends.`,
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
    console.error(`Meet creation failed for session ${s.id}`, err);
    const updated = await db.tutoringSession.update({ where: { id: s.id }, data: { meetAttempts: { increment: 1 } } });
    if (updated.meetAttempts >= MAX_MEET_ATTEMPTS || s.startsAt.getTime() - now.getTime() < 30 * 60000) {
      const { count } = await db.tutoringSession.updateMany({
        where: { id: s.id, status: "confirmed", meetUrl: null },
        data: { status: "cancelled", cancelledAt: now, cancelReason: "We couldn't create the Google Meet", ...(volunteer || direct ? {} : { paymentStatus: "refunded" as const }) },
      });
      if (count) {
        if (direct) await refundBookingFee(s, "no-meet");
        if (volunteer || direct) {
          await sendEmailSafely(
            sessionCancelledEmail({ to: s.learner.email, byName: "TierUp", subject: s.subject.name, when: whenText(s.startsAt, s.durationMin, s.learner.timeZone ?? DEFAULT_TZ), reason: "We couldn't create the Google Meet", url: `${appUrl()}/find?path=independent` }),
          );
        } else {
          await refund(s, "no-meet", "We couldn't set up the Google Meet for this session, so it was cancelled and your payment refunded in full. Sorry about that.");
        }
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
  const volunteer = s.sessionType === "volunteer";
  const payer = payerEmail(s);
  const parentPays = payer !== s.learner.email;

  if (s.payMethod === "direct") {
    // FEATURE_SPEC §4: the instructions go only to the payer (the parent for an under-18 learner), never the learner.
    const { text: instructions } = await readPayInstructions({ kind: "email", sessionId: s.id }, s.tutorId);
    const direct = { price: dollars(s.priceCents ?? 0), fee: s.bookingFeeCents ? dollars(s.bookingFeeCents) : null };
    await sendEmailSafely(
      paidBookingEmail({ ...base, to: s.learner.email, audience: "learner", otherName: tutorName, when: learnerWhen, amount: null, direct: { ...direct, instructions: parentPays ? null : instructions, parentPays } }),
    );
    await sendEmailSafely(
      paidBookingEmail({ ...base, to: s.tutor.email, audience: "tutor", otherName: learnerName, when: whenText(s.startsAt, s.durationMin, s.tutor.timeZone ?? DEFAULT_TZ), amount: null, direct: { ...direct, instructions: null, parentPays } }),
    );
    if (parentPays) {
      await sendEmailSafely(
        paidBookingEmail({ ...base, to: payer, audience: "parent", otherName: tutorName, studentName: learnerName, when: learnerWhen, amount: null, direct: { ...direct, instructions, parentPays } }),
      );
    }
    return;
  }

  // Volunteer sessions: amount null ("Free · volunteer"); the parent got their heads-up at booking.
  await sendEmailSafely(paidBookingEmail({ ...base, to: s.learner.email, audience: "learner", otherName: tutorName, when: learnerWhen, amount: volunteer ? null : dollars(total(s)) }));
  await sendEmailSafely(
    paidBookingEmail({ ...base, to: s.tutor.email, audience: "tutor", otherName: learnerName, when: whenText(s.startsAt, s.durationMin, s.tutor.timeZone ?? DEFAULT_TZ), amount: volunteer ? null : dollars(tutorShare(s)) }),
  );
  if (!volunteer && parentPays) {
    await sendEmailSafely(paidBookingEmail({ ...base, to: payer, audience: "parent", otherName: tutorName, studentName: learnerName, when: learnerWhen, amount: dollars(total(s)) }));
  }
}

/** Job: sessions still waiting for their Meet (a failed first try) get another attempt. */
export async function retryMeets(now = new Date()) {
  const waiting = await db.tutoringSession.findMany({
    where: {
      path: "independent",
      format: "online",
      status: "confirmed",
      meetUrl: null,
      startsAt: { gt: now },
      OR: [{ sessionType: "volunteer" }, { payMethod: "direct" }, { paymentStatus: "held" }],
    },
    select: { id: true },
  });
  for (const w of waiting) await ensureMeet(w.id, now);
  return { tried: waiting.length };
}

// ─── Confirmation (2l) ──────────────────────────────────────────────────────

/**
 * The learner's answer after an independent session. Runs inside the review transaction
 * (lifecycle.completeAndReview).
 * - Stripe: "It happened" releases the tutor's share; "No-show" or "Problem" holds it and opens a refund review.
 * - Volunteer: "It happened" adds the session to the tutor's volunteer log (once: sessionId is unique);
 *   "No-show" or "Problem" opens a Trust & Safety case and adds no hours.
 * - Direct: "It happened" marks it done (the payment is between the families); "No-show" or "Problem" opens a
 *   Trust & Safety case, which can refund the $1 booking fee for a confirmed no-show.
 */
export async function settleIndependentReview(tx: Prisma.TransactionClient, sessionId: string, happened: "yes" | "cut_short" | "no_show", now: Date) {
  const confirmation = happened === "yes" ? "happened" : happened === "no_show" ? "no_show" : "problem";
  const noMoney = await tx.tutoringSession.findFirst({
    where: { id: sessionId, path: "independent", OR: [{ sessionType: "volunteer" }, { payMethod: "direct" }] },
  });
  if (noMoney) {
    await tx.tutoringSession.update({ where: { id: sessionId }, data: { confirmation, confirmedAt: now } });
    if (happened === "yes" && noMoney.sessionType === "volunteer") await addVolunteerHours(tx, noMoney, "learner_confirmed", now);
    return;
  }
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
 * FEATURE_SPEC §3 rule 4: the only way volunteer hours are created. Idempotent (sessionId is unique), so a
 * second confirmation or the auto-confirm job never adds them twice. Returns whether hours were added.
 */
export async function addVolunteerHours(
  tx: Prisma.TransactionClient,
  s: { id: string; tutorId: string; durationMin: number },
  source: "learner_confirmed" | "auto_attendance" | "trust_safety",
  now: Date,
): Promise<boolean> {
  const { count } = await tx.volunteerHourEntry.createMany({
    data: [{ tutorId: s.tutorId, sessionId: s.id, minutes: s.durationMin, source, confirmedAt: now }],
    skipDuplicates: true,
  });
  return count > 0;
}

/** "1h added to your volunteer log", after the transaction that added them. */
export async function notifyVolunteerHours(sessionId: string) {
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, include: { tutor: true, subject: true, volunteerHour: true } });
  if (!s?.volunteerHour) return;
  await sendEmailSafely(volunteerHoursAddedEmail({ to: s.tutor.email, minutes: s.volunteerHour.minutes, subject: s.subject.name, url: `${appUrl()}/dashboard` }));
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
      OR: [{ path: "independent", paymentStatus: "held" }, { path: "independent", sessionType: "volunteer" }, { path: "independent", payMethod: "direct" }, { path: "school" }],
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

/**
 * Job: no answer 48 h after the end.
 * - Paid: confirms the session ("auto") and releases the tutor's share.
 * - Volunteer: confirms it and adds the hours only if attendance shows both were there (both library
 *   check-ins, or both in the Meet for 80% of the slot). Otherwise it stays unconfirmed, with no hours.
 * - Direct: confirmed the same way (attendance), with no money involved.
 */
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

  const cutoff = new Date(now.getTime() - AUTO_CONFIRM_HOURS * HOUR);
  const unpaid = await db.tutoringSession.findMany({
    where: {
      path: "independent",
      status: "confirmed",
      review: { is: null },
      confirmation: null,
      startsAt: { lt: cutoff },
      OR: [{ sessionType: "volunteer" }, { payMethod: "direct" }],
    },
    include: { attendance: true },
  });
  let volunteerConfirmed = 0;
  let directConfirmed = 0;
  for (const s of unpaid) {
    if (s.startsAt.getTime() + s.durationMin * 60000 + AUTO_CONFIRM_HOURS * HOUR > now.getTime()) continue;
    if (!attendanceProves(s)) continue;
    const result = await db.$transaction(async (tx) => {
      const { count } = await tx.tutoringSession.updateMany({
        where: { id: s.id, status: "confirmed", confirmation: null },
        data: { status: "completed", confirmation: "auto", confirmedAt: now },
      });
      if (!count) return null;
      return s.sessionType === "volunteer" ? ((await addVolunteerHours(tx, s, "auto_attendance", now)) ? "hours" : null) : "direct";
    });
    if (result === "hours") {
      volunteerConfirmed++;
      await notifyVolunteerHours(s.id);
    } else if (result === "direct") directConfirmed++;
  }
  return { confirmed, volunteerConfirmed, directConfirmed };
}

// ─── Meet attendance ────────────────────────────────────────────────────────

/** Meet needs a little time after a call to finish its participant records. */
const ATTENDANCE_DELAY_MIN = 15;

/**
 * Job: after an independent online session ends, read who was in the Meet and when (MeetAttendance), once.
 * Participants are matched to the learner and tutor by their Google account ID: since M8 both sign in to
 * the independent path with Google, so we hold it (Account.providerAccountId). Anyone unmatched (a guest, a
 * different Google account) is left out, so their time can't count for auto-confirm; nobody gets hours
 * they didn't earn. Gives up after the auto-confirm window.
 */
export async function syncMeetAttendance(now = new Date()) {
  const due = await db.tutoringSession.findMany({
    where: {
      path: "independent",
      format: "online",
      meetSpaceName: { not: null },
      attendanceSyncedAt: null,
      status: { in: ["confirmed", "completed", "no_show"] },
      startsAt: { gt: new Date(now.getTime() - (AUTO_CONFIRM_HOURS + 24) * HOUR), lt: now },
    },
    include: {
      learner: { select: { accounts: { where: { provider: "google" }, select: { providerAccountId: true } } } },
      tutor: { select: { accounts: { where: { provider: "google" }, select: { providerAccountId: true } } } },
    },
  });
  const meet = await getMeetProvider();
  let synced = 0;
  for (const s of due) {
    if (s.startsAt.getTime() + (s.durationMin + ATTENDANCE_DELAY_MIN) * 60000 > now.getTime()) continue;
    try {
      const result = await meet.fetchAttendance({ spaceName: s.meetSpaceName, organizer: s.meetOrganizer });
      if (result.state === "pending") continue;
      const who = new Map<string, string>();
      for (const a of s.learner.accounts) who.set(a.providerAccountId, s.learnerId);
      for (const a of s.tutor.accounts) who.set(a.providerAccountId, s.tutorId);
      const rows = result.spans
        .map((x) => ({ userId: x.googleUserId ? who.get(x.googleUserId) : undefined, joinedAt: x.joinedAt, leftAt: x.leftAt }))
        .filter((x): x is { userId: string; joinedAt: Date; leftAt: Date | null } => !!x.userId);
      await db.$transaction([
        db.meetAttendance.deleteMany({ where: { sessionId: s.id } }),
        db.meetAttendance.createMany({ data: rows.map((r) => ({ ...r, sessionId: s.id })) }),
        db.tutoringSession.update({ where: { id: s.id }, data: { attendanceSyncedAt: now } }),
      ]);
      synced++;
    } catch (err) {
      console.error(`Couldn't read Meet attendance for session ${s.id}`, err);
    }
  }
  return { synced };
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
  const volunteer = s.sessionType === "volunteer";
  const direct = s.payMethod === "direct";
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
  // FEATURE_SPEC §8 rule 6: the $1 booking fee comes back 24 h+ ahead (or when the tutor cancels).
  const feeRefunded = direct && refundIt && (await refundBookingFee(s, "cancel"));

  const byName = displayName(byTutor ? s.tutor.name : s.learner.name);
  const other = byTutor ? s.learner : s.tutor;
  // Volunteer sessions: no money. A learner's late cancellation counts toward their reliability (T&S sees it).
  const moneyNote = volunteer
    ? undefined
    : direct
      ? "This was paid directly between your families, so there's nothing for TierUp to refund to you."
    : refundIt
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
      ...(byTutor || !moneyNote || direct ? {} : { moneyNote }),
    }),
  );
  if (direct) {
    if (!s.bookingFeeCents) return { toast: refundIt ? "Session cancelled." : "Session cancelled. Late cancellations count against your reliability." };
    return {
      toast: feeRefunded
        ? "Session cancelled. The booking fee is being refunded."
        : "Session cancelled. Cancelling within 24 hours doesn't refund the booking fee.",
    };
  }
  if (volunteer) {
    return { toast: refundIt ? "Session cancelled." : "Session cancelled. Late cancellations count against your reliability." };
  }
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
