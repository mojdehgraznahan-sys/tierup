import "server-only";
import { z } from "zod";
import type { Path, Role } from "@prisma/client";
import { db } from "@/server/db";
import { micWindow } from "@/server/services/transcripts";
import { checkInState } from "@/server/services/checkin";
import { directionsUrl } from "@/lib/places";
import { DEFAULT_TZ } from "@/lib/windows";
import { tutorShareCents } from "@/server/policies/independent";
import { FREE_CANCEL_HOURS, NOT_A_FIT_MINUTES, isFirstWithTutor } from "@/server/services/independent-sessions";
import { UserError } from "@/server/errors";
import { hasParentConsent, MESSAGING_BEFORE_CONSENT } from "@/server/policies/rules";
import { sessionWhen } from "@/server/services/sessions";
import { PAYMENT_KIND, detectContactInfo, redactContactInfo } from "@/lib/moderation";
import { reviewEditable, reviewerLabel } from "@/lib/review";
import { toPublicReview } from "@/server/services/reviews";
import { displayName } from "@/lib/names";

const PAGE = 200;
const RATE_LIMIT_PER_MINUTE = 20;

type Viewer = { id: string; roles: Role[]; schoolId: string | null };
export type ThreadRole = "learner" | "tutor" | "staff";

export type MessageDTO = {
  id: string;
  body: string;
  createdAt: string;
  senderId: string;
  senderName: string;
  mine: boolean;
  flagged: boolean;
  /** Contact details were removed before delivery (the sender sees a note; staff see the original). */
  redacted: boolean;
};

const threadInclude = {
  learner: { select: { id: true, name: true, grade: true, schoolId: true, timeZone: true, school: { include: { slots: true } } } },
  tutor: { select: { id: true, name: true, schoolId: true, timeZone: true, tutorStatus: true } },
  subject: true,
  session: { include: { review: true, summary: true, cancelledBy: { select: { id: true, name: true } }, publicPlace: true } },
} as const;

/**
 * Who may see a thread: its learner and tutor, plus staff at either person's school
 * ("School staff can view this chat"). Independent threads are never visible to school staff.
 * Returns null when the viewer has no access.
 */
export function threadRole(
  viewer: Viewer,
  thread: { learnerId: string; tutorId: string; path: Path; learner: { schoolId: string | null }; tutor: { schoolId: string | null } },
): ThreadRole | null {
  if (thread.learnerId === viewer.id) return "learner";
  if (thread.tutorId === viewer.id) return "tutor";
  // TierUp's Trust & Safety team reads independent chats (read-only, like school staff).
  if (thread.path === "independent" && viewer.roles.includes("trust_safety")) return "staff";
  if (
    thread.path === "school" &&
    viewer.roles.includes("staff") &&
    viewer.schoolId &&
    (thread.learner.schoolId === viewer.schoolId || thread.tutor.schoolId === viewer.schoolId)
  ) {
    return "staff";
  }
  return null;
}

async function loadThread(viewer: Viewer, threadId: string) {
  const thread = await db.thread.findUnique({ where: { id: threadId }, include: threadInclude });
  if (!thread) return null;
  const role = threadRole(viewer, thread);
  return role ? { thread, role } : null;
}

/** Staff and Trust & Safety ("staff" role) read the original text of a message whose contact details were removed. */
function toDTO(
  viewer: Viewer,
  m: { id: string; body: string; originalBody: string | null; createdAt: Date; senderId: string; flagged: boolean; sender: { name: string | null } },
  role: ThreadRole,
): MessageDTO {
  return {
    id: m.id,
    body: role === "staff" ? (m.originalBody ?? m.body) : m.body,
    redacted: m.originalBody !== null,
    createdAt: m.createdAt.toISOString(),
    senderId: m.senderId,
    senderName: displayName(m.sender.name),
    mine: m.senderId === viewer.id,
    flagged: m.flagged,
  };
}

async function markRead(threadId: string, role: ThreadRole) {
  if (role === "staff") return;
  await db.thread.update({
    where: { id: threadId },
    data: role === "learner" ? { learnerLastReadAt: new Date() } : { tutorLastReadAt: new Date() },
  });
}

const STATUS_LABEL = { requested: "Requested", confirmed: "Confirmed", completed: "Done", no_show: "No-show", cancelled: "Cancelled" } as const;

/** The viewer's threads on one path (as learner or tutor), most recent activity first. */
export async function listThreads(viewer: Viewer, path: Path) {
  const threads = await db.thread.findMany({
    where: { path, OR: [{ learnerId: viewer.id }, { tutorId: viewer.id }] },
    include: { ...threadInclude, messages: { orderBy: { createdAt: "desc" }, take: 1 } },
    orderBy: { lastMessageAt: "desc" },
  });
  // Upcoming booked sessions first (soonest first), then everything else by latest activity.
  const now = Date.now();
  const upcoming = (t: (typeof threads)[number]) =>
    t.session?.status === "confirmed" && t.session.startsAt.getTime() + t.session.durationMin * 60000 > now;
  threads.sort((a, b) => {
    const ua = upcoming(a);
    const ub = upcoming(b);
    if (ua !== ub) return ua ? -1 : 1;
    if (ua && ub) return a.session!.startsAt.getTime() - b.session!.startsAt.getTime();
    return b.lastMessageAt.getTime() - a.lastMessageAt.getTime();
  });

  return threads.map((t) => {
    const asLearner = t.learnerId === viewer.id;
    const other = asLearner ? t.tutor : t.learner;
    const lastRead = asLearner ? t.learnerLastReadAt : t.tutorLastReadAt;
    const last = t.messages[0];
    const labels = new Map((t.learner.school?.slots ?? []).map((s) => [s.startMinute, s.label]));
    return {
      id: t.id,
      subjectName: t.subject.name,
      otherName: displayName(other.name),
      when: t.session
        ? t.session.path === "independent"
          ? independentWhen(t.session.startsAt, (asLearner ? t.learner.timeZone : t.tutor.timeZone) ?? DEFAULT_TZ)
          : sessionWhen(t.session.startsAt, labels)
        : null,
      status: t.session ? STATUS_LABEL[t.session.status] : "Not booked",
      unread: !!last && last.senderId !== viewer.id && (!lastRead || last.createdAt > lastRead),
    };
  });
}

/** Everything the Sessions page needs for one thread. Marks it read for participants. */
export async function threadView(viewer: Viewer, threadId: string) {
  const found = await loadThread(viewer, threadId);
  if (!found) return null;
  const { thread, role } = found;

  const messages = await db.message.findMany({
    where: { threadId },
    include: { sender: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: PAGE,
  });
  await markRead(threadId, role);

  const labels = new Map((thread.learner.school?.slots ?? []).map((s) => [s.startMinute, s.label]));
  const s = thread.session;
  const paid = s && s.path === "independent" ? await independentDetails(s, role) : null;
  return {
    id: thread.id,
    path: thread.path,
    role,
    learner: { id: thread.learner.id, name: displayName(thread.learner.name) },
    tutor: { id: thread.tutor.id, name: displayName(thread.tutor.name) },
    subject: { id: thread.subjectId, name: thread.subject.name },
    session: s
      ? {
          id: s.id,
          status: s.status,
          statusLabel: STATUS_LABEL[s.status],
          // Independent sessions cross time zones: each person sees their own.
          when:
            s.path === "independent"
              ? independentWhen(s.startsAt, (role === "tutor" ? thread.tutor.timeZone : thread.learner.timeZone) ?? DEFAULT_TZ)
              : sessionWhen(s.startsAt, labels),
          startsAt: s.startsAt,
          durationMin: s.durationMin,
          format: s.format,
          location: s.location,
          locationKind: s.locationKind,
          place: s.publicPlace ? { name: s.publicPlace.name, directionsUrl: directionsUrl(s.publicPlace) } : null,
          checkIn: s.status !== "cancelled" ? checkInState(s, viewer.id, (role === "tutor" ? thread.tutor.timeZone : thread.learner.timeZone) ?? null) : null,
          meetUrl: s.meetUrl,
          started: s.startsAt.getTime() <= Date.now(),
          renderedAt: Date.now(),
          /** An under-18 learner's parent paid, and can see the check-ins from their payment link. */
          parentSees: !!s.payToken,
          tutorNotes: role === "learner" ? null : s.tutorNotes,
          tutorWrappedUp: !!s.tutorWrappedUpAt,
          learnerShowedUp: s.learnerShowedUp,
          tutorFeedback: role === "learner" ? null : s.tutorFeedback,
          summary: s.summary?.generatedAt ? { topics: s.summary.topics, nextSteps: s.summary.nextSteps } : null,
          transcribe: s.transcribe,
          transcriptSource: s.transcriptSource as "google_meet" | "mic" | null,
          transcriptReady: !!s.transcriptReadyAt,
          micWindow: micWindow(s),
          cancelledBy: s.cancelledBy ? displayName(s.cancelledBy.name) : null,
          cancelledByMe: s.cancelledById === viewer.id,
          cancelReason: s.cancelReason,
          /** How a review from this learner would show ("10th grader · Algebra II · Dec"): the popup's privacy note. */
          reviewerLabel: role === "learner" ? (s.review?.reviewerLabel ?? reviewerLabel(thread.learner.grade, thread.subject.name, new Date())) : null,
          /** The learner's "Did it happen?" answer (or "auto"), null until answered. */
          confirmation: s.confirmation,
          review: s.review
            ? {
                ...toPublicReview(s.review, viewer.id),
                /** A moderator hid the review or its comment (the learner and tutor still see that it exists). */
                hidden: s.review.status === "hidden",
                commentHidden: !!s.review.comment && s.review.commentStatus === "hidden",
                editable: role === "learner" && reviewEditable(s.review.createdAt),
                /** The learner's own comment as posted (even if a moderator hid it), to start the edit form from. */
                commentForEdit: role === "learner" ? s.review.comment : null,
              }
            : null,
          independent: paid,
        }
      : null,
    messages: messages.reverse().map((m) => toDTO(viewer, m, role)),
  };
}

/** Messages newer than `after` (for polling). Marks the thread read. */
export async function messagesSince(viewer: Viewer, threadId: string, after: Date) {
  const found = await loadThread(viewer, threadId);
  if (!found) throw new UserError("You don't have access to this chat.");
  const messages = await db.message.findMany({
    where: { threadId, createdAt: { gt: after } },
    include: { sender: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
    take: PAGE,
  });
  if (messages.length) await markRead(threadId, found.role);
  return messages.map((m) => toDTO(viewer, m, found.role));
}

const bodySchema = z.string().trim().min(1, "Type a message").max(2000, "Messages can be up to 2,000 characters");

/**
 * Sends a message. Only the learner and tutor can send (staff read only). Messages that look like
 * off-platform contact are flagged and an automatic report goes to staff (or Trust & Safety). Contact
 * details themselves (phone, email, @handle) are replaced with "[removed]" in what the other person
 * sees; the original is kept in originalBody for staff only.
 */
export async function sendMessage(viewer: Viewer, threadId: string, rawBody: string) {
  const body = bodySchema.parse(rawBody);
  const found = await loadThread(viewer, threadId);
  if (!found) throw new UserError("You don't have access to this chat.");
  const { thread, role } = found;
  if (role === "staff") throw new UserError("Staff can read chats but not post in them.");

  const me = await db.user.findUniqueOrThrow({ where: { id: viewer.id }, include: { consent: true, tutorStatus: true, independentTutor: { select: { volunteerOn: true, paidOn: true } } } });
  if (!MESSAGING_BEFORE_CONSENT && !hasParentConsent(me)) throw new UserError("You can message once your parent approves.");
  // Pauses are per path: a tutor paused on one path can still message on the other.
  const paused = thread.path === "independent" ? me.tutorStatus?.pausedIndependent : me.tutorStatus?.paused;
  if (role === "tutor" && paused) throw new UserError("Your tutoring is paused, so you can't send messages.");

  const recent = await db.message.count({ where: { senderId: viewer.id, createdAt: { gt: new Date(Date.now() - 60000) } } });
  if (recent >= RATE_LIMIT_PER_MINUTE) throw new UserError("You're sending messages too fast. Wait a minute and try again.");

  const flags = detectContactInfo(body);
  const clean = redactContactInfo(body);
  const message = await db.$transaction(async (tx) => {
    const m = await tx.message.create({
      data: { threadId, senderId: viewer.id, body: clean.text, originalBody: clean.redacted ? body : null, flagged: flags.length > 0 },
      include: { sender: { select: { name: true } } },
    });
    await tx.thread.update({
      where: { id: threadId },
      data: { lastMessageAt: m.createdAt, ...(role === "learner" ? { learnerLastReadAt: m.createdAt } : { tutorLastReadAt: m.createdAt }) },
    });
    if (flags.length) {
      // One open automatic report per thread; later flags attach to the same thread for staff to read.
      const open = await tx.report.findFirst({ where: { threadId, automatic: true, status: "new" } });
      if (!open) {
        await tx.report.create({
          data: {
            automatic: true,
            path: thread.path,
            againstUserId: viewer.id,
            threadId,
            sessionId: thread.session?.id,
            messageId: m.id,
            // Payment talk goes to Trust & Safety as its own kind (FEATURE_SPEC 2026-12-02 §4 rule 2): the structured
            // payment-instructions field is the only allowed route. A volunteer-only tutor asking is noted.
            reason: flags.includes(PAYMENT_KIND)
              ? `Payment details shared in chat (auto-flagged: ${flags.join(", ")})${
                  thread.path === "independent" && role === "tutor" && me.independentTutor?.volunteerOn && !me.independentTutor.paidOn ? " · from a volunteer tutor" : ""
                }`
              : `Possible off-platform contact (auto-flagged: ${flags.join(", ")})`,
          },
        });
      }
    }
    return m;
  });

  return toDTO(viewer, message, role);
}

/** Number of threads with unread messages, for the nav badge: on one path, or on both when `path` is left out. */
export async function unreadCount(viewerId: string, path?: Path): Promise<number> {
  const counts = await unreadCounts(viewerId);
  return path ? counts[path] : counts.school + counts.independent;
}

/** Threads with unread messages, per path (the header shows a dot on the path that isn't active). */
export async function unreadCounts(viewerId: string): Promise<Record<Path, number>> {
  const rows = await db.$queryRaw<{ path: Path; n: bigint }[]>`
    SELECT t."path" AS path, COUNT(*) AS n FROM "Thread" t
    WHERE (t."learnerId" = ${viewerId} OR t."tutorId" = ${viewerId})
      AND EXISTS (
        SELECT 1 FROM "Message" m
        WHERE m."threadId" = t.id AND m."senderId" <> ${viewerId}
          AND m."createdAt" > COALESCE(CASE WHEN t."learnerId" = ${viewerId} THEN t."learnerLastReadAt" ELSE t."tutorLastReadAt" END, 'epoch'::timestamp)
      )
    GROUP BY t."path"`;
  const n = (p: Path) => Number(rows.find((r) => r.path === p)?.n ?? 0);
  return { school: n("school"), independent: n("independent") };
}

function independentWhen(startsAt: Date, tz: string) {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(startsAt).replace(",", "");
  const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(startsAt).toLowerCase();
  return `${day} · ${time}`;
}

/** Paid-session details for the session panel (independent path only). */
async function independentDetails(
  s: {
    id: string;
    learnerId: string;
    tutorId: string;
    startsAt: Date;
    durationMin: number;
    status: string;
    paymentStatus: string;
    sessionType: string;
    payMethod: string;
    bookingFeeCents: number | null;
    bookingFeeStatus: string;
    confirmation: string | null;
    priceCents: number | null;
    serviceFeeCents: number | null;
    platformFeeCents: number | null;
  },
  role: ThreadRole,
  now = new Date(),
) {
  const sinceStart = now.getTime() - s.startsAt.getTime();
  const inFirstMinutes = sinceStart >= 0 && sinceStart <= NOT_A_FIT_MINUTES * 60000;
  return {
    totalCents: (s.priceCents ?? 0) + (s.serviceFeeCents ?? 0),
    tutorCents: tutorShareCents(s),
    paymentStatus: s.paymentStatus,
    /** Booked with a volunteer tutor: free, and a confirmation adds to their volunteer log. */
    volunteer: s.sessionType === "volunteer",
    /** Paid directly between families: the price goes to the tutor's family; TierUp only took the booking fee. */
    direct: s.payMethod === "direct" ? { priceCents: s.priceCents ?? 0, feeCents: s.bookingFeeCents ?? 0, feeStatus: s.bookingFeeStatus } : null,
    confirmation: s.confirmation,
    freeCancel: s.startsAt.getTime() - now.getTime() >= FREE_CANCEL_HOURS * 3600000,
    notAFit: role === "learner" && s.status === "confirmed" && s.paymentStatus === "held" && inFirstMinutes && (await isFirstWithTutor(s)),
  };
}
