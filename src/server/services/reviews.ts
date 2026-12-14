import "server-only";
import { Prisma, type Path } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import { reviewParentEmail, reviewReplyEmail } from "@/server/email/templates";
import { parentConsentEnabled } from "@/server/policies/rules";
import { sessionWhen } from "@/server/services/sessions";
import { detectContactInfo, redactContactInfo } from "@/lib/moderation";
import { displayName } from "@/lib/names";
import { LOW_RATING, REVIEW_MAX, type RatingStats, emptyStats, hasReview, reviewEditable, reviewFields, reviewerLabel } from "@/lib/review";

// Ratings and reviews (handoff v3, SPEC_REVIEWS §2 and §5; PLAN.md §2). A review exists only for a session the
// learner confirmed happened, and only with stars, tags or a comment. Personal details are removed from comments
// and replies (the original is kept for moderators), and public reads never carry the learner's id.

type Tx = Prisma.TransactionClient;
const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";
const MIN = 60000;

/** Comments and replies: personal details become "[removed]"; any match (details or phrases) is reported. */
function scrub(raw: string | null) {
  if (!raw) return { text: null, original: null, flags: [] as string[] };
  const flags = detectContactInfo(raw);
  const { text, redacted } = redactContactInfo(raw);
  return { text: text.slice(0, REVIEW_MAX), original: redacted ? raw : null, flags };
}

const contactReason = (where: "comment" | "reply", flags: string[], redacted: boolean) =>
  `${redacted ? `Personal details removed from a review ${where}` : `Possible off-platform contact in a review ${where}`} (auto-flagged: ${flags.join(", ")})`;

type SessionForReview = {
  id: string;
  learnerId: string;
  tutorId: string;
  threadId: string;
  path: Path;
  learner: { grade: number | null };
  subject: { name: string };
};

/**
 * Writes the review inside the caller's transaction (confirmSession, or postReview). Opens a private report for
 * a comment with contact details and for a low rating (as before v3). Returns whether anything was removed.
 */
export async function writeReview(tx: Tx, s: SessionForReview, fields: z.output<typeof reviewFields>, now: Date) {
  const comment = scrub(fields.comment);
  let review;
  try {
    review = await tx.review.create({
      data: {
        sessionId: s.id,
        learnerId: s.learnerId,
        tutorId: s.tutorId,
        path: s.path,
        stars: fields.stars ?? null,
        tags: fields.tags,
        comment: comment.text,
        commentOriginal: comment.original,
        reviewerLabel: reviewerLabel(s.learner.grade, s.subject.name, now),
        createdAt: now,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new UserError("You've already reviewed this session.");
    throw err;
  }
  const base = { automatic: true, sessionId: s.id, threadId: s.threadId, reviewId: review.id, path: s.path };
  if (comment.flags.length) {
    await tx.report.create({ data: { ...base, againstUserId: s.learnerId, reason: contactReason("comment", comment.flags, !!comment.original) } });
  }
  if (fields.stars && fields.stars <= LOW_RATING) {
    await tx.report.create({
      data: { ...base, reporterId: s.learnerId, againstUserId: s.tutorId, reason: `Low rating (${fields.stars}★)${fields.comment ? `: ${fields.comment}` : ""}` },
    });
  }
  return { reviewId: review.id, redacted: !!comment.original };
}

/** Where the parent's copy of a review goes (decision Q5), or null. Parents who turned off FYI emails get none. */
function reviewParentRecipient(path: Path, learner: { parentEmail: string | null; parentSummariesOff: boolean; consent: { parentEmail: string } | null }) {
  if (learner.parentSummariesOff) return null;
  // The independent path always has a consent parent for under-18s; the school path has one only while consent is on.
  const consentParent = learner.consent && (path === "independent" || parentConsentEnabled()) ? learner.consent.parentEmail : null;
  return consentParent ?? learner.parentEmail;
}

/** Emails the learner's parent a copy of the review (after the transaction that posted it). */
export async function sendReviewParentCopy(reviewId: string) {
  const r = await db.review.findUnique({
    where: { id: reviewId },
    include: {
      session: {
        include: { subject: true, tutor: { select: { name: true } }, learner: { include: { consent: true, school: { include: { slots: true } } } } },
      },
    },
  });
  if (!r) return;
  const s = r.session;
  const to = reviewParentRecipient(r.path, s.learner);
  if (!to) return;
  await sendEmailSafely(
    reviewParentEmail({
      to,
      studentName: displayName(s.learner.name),
      tutorName: displayName(s.tutor.name),
      subject: s.subject.name,
      when: sessionWhen(s.startsAt, new Map((s.learner.school?.slots ?? []).map((sl) => [sl.startMinute, sl.label]))),
      stars: r.stars,
      tags: r.tags,
      comment: r.comment,
      url: r.path === "independent" && s.payToken ? `${appUrl()}/pay/${s.payToken}` : undefined,
    }),
  );
}

/**
 * POST a review for a session the learner already confirmed happened (SPEC_REVIEWS §5 rule 1). The usual way in
 * is the confirm popup (lifecycle.confirmSession), which writes it in the same transaction as the outcome.
 */
export async function postReview(learnerId: string, sessionId: string, raw: z.input<typeof reviewFields>, now = new Date()) {
  const fields = reviewFields.parse(raw);
  if (!hasReview(fields)) throw new UserError("Add stars, a tag or a comment.");
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId }, include: { learner: { select: { grade: true } }, subject: true, review: true } });
  if (!s || s.learnerId !== learnerId) throw new UserError("You can only review your own sessions.");
  if (s.confirmation !== "happened") throw new UserError("You can review a session once you've confirmed it happened.");
  if (s.review) throw new UserError("You've already reviewed this session.");
  const result = await db.$transaction((tx) => writeReview(tx, s, fields, now));
  await sendReviewParentCopy(result.reviewId);
  return result;
}

async function ownReview(learnerId: string, reviewId: string, now: Date) {
  const r = await db.review.findUnique({ where: { id: reviewId } });
  if (!r || r.learnerId !== learnerId) throw new UserError("You can only change your own review.");
  if (!reviewEditable(r.createdAt, now)) throw new UserError("Reviews can be changed for 7 days after posting.");
  return r;
}

/** The learner edits their review within 7 days (decision Q2). A moderator's hide stays in place. */
export async function editReview(learnerId: string, reviewId: string, raw: z.input<typeof reviewFields>, now = new Date()) {
  const fields = reviewFields.parse(raw);
  if (!hasReview(fields)) throw new UserError("Add stars, a tag or a comment, or delete the review.");
  const r = await ownReview(learnerId, reviewId, now);
  // The edit form starts from the comment as shown (redacted), so that, or the original, counts as unchanged.
  const commentChanged = fields.comment !== r.comment && fields.comment !== r.commentOriginal;
  const comment = commentChanged ? scrub(fields.comment) : { text: r.comment, original: r.commentOriginal, flags: [] as string[] };
  await db.$transaction(async (tx) => {
    await tx.review.update({
      where: { id: r.id },
      data: { stars: fields.stars ?? null, tags: fields.tags, comment: comment.text, commentOriginal: comment.original },
    });
    const base = { automatic: true, sessionId: r.sessionId, reviewId: r.id, path: r.path };
    if (comment.flags.length) {
      await tx.report.create({ data: { ...base, againstUserId: r.learnerId, reason: contactReason("comment", comment.flags, !!comment.original) } });
    }
    const newlyLow = !!fields.stars && fields.stars <= LOW_RATING && !(r.stars && r.stars <= LOW_RATING);
    if (newlyLow) {
      await tx.report.create({
        data: { ...base, reporterId: r.learnerId, againstUserId: r.tutorId, reason: `Low rating (${fields.stars}★)${fields.comment ? `: ${fields.comment}` : ""}` },
      });
    }
  });
  return { toast: commentChanged && comment.original ? "Review updated. We removed contact details from your comment." : "Review updated" };
}

/** The learner deletes their review within 7 days (decision Q2). The session stays confirmed. */
export async function deleteReview(learnerId: string, reviewId: string, now = new Date()) {
  const r = await ownReview(learnerId, reviewId, now);
  await db.review.delete({ where: { id: r.id } });
  return { toast: "Review deleted" };
}

// ─── Reading ────────────────────────────────────────────────────────────────

/** A review as anyone may see it: no learner id, no hidden text. */
export type PublicReview = {
  id: string;
  stars: number | null;
  tags: string[];
  comment: string | null;
  reviewerLabel: string;
  createdAt: Date;
  /** "✓ Accepted by {Tutor}". */
  accepted: boolean;
  reply: string | null;
  replyAt: Date | null;
  /** The viewer wrote it ("Your review"). */
  mine: boolean;
};

type ReviewRow = Prisma.ReviewGetPayload<object>;

export function toPublicReview(r: ReviewRow, viewerId?: string | null): PublicReview {
  return {
    id: r.id,
    stars: r.stars,
    tags: r.tags,
    // Redacted when posted; redacting again on the way out costs nothing and covers anything older.
    comment: r.comment && r.commentStatus === "visible" ? redactContactInfo(r.comment).text : null,
    reviewerLabel: r.reviewerLabel,
    createdAt: r.createdAt,
    accepted: !!r.acceptedAt,
    reply: r.reply && r.replyStatus === "visible" ? redactContactInfo(r.reply).text : null,
    replyAt: r.reply && r.replyStatus === "visible" ? r.replyAt : null,
    mine: !!viewerId && r.learnerId === viewerId,
  };
}

/** A tutor's visible reviews on one path, newest first, a page at a time (SPEC_REVIEWS §5 rule 4). */
export async function reviewsFor(tutorId: string, path: Path, opts: { cursor?: string | null; take?: number; viewerId?: string | null } = {}) {
  const take = Math.min(Math.max(opts.take ?? 10, 1), 50);
  const rows = await db.review.findMany({
    where: { tutorId, path, status: "visible" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, take);
  return { reviews: page.map((r) => toPublicReview(r, opts.viewerId)), nextCursor: rows.length > take ? page[page.length - 1]!.id : null };
}

/**
 * Rating stats per tutor on one path, from visible reviews (SPEC_REVIEWS §2 rule 3, decision Q7): one grouped
 * query, so it's always exact. The average uses stars only; comments count only while visible.
 */
export async function ratingStats(tutorIds: string[], path: Path): Promise<Map<string, RatingStats>> {
  const out = new Map<string, RatingStats>(tutorIds.map((id) => [id, emptyStats()]));
  if (tutorIds.length === 0) return out;
  const rows = await db.$queryRaw<
    { tutorId: string; rc: bigint; rs: bigint; c1: bigint; c2: bigint; c3: bigint; c4: bigint; c5: bigint; cc: bigint; total: bigint }[]
  >`
    SELECT "tutorId",
      COUNT("stars") AS rc, COALESCE(SUM("stars"), 0) AS rs,
      COUNT(*) FILTER (WHERE "stars" = 1) AS c1, COUNT(*) FILTER (WHERE "stars" = 2) AS c2,
      COUNT(*) FILTER (WHERE "stars" = 3) AS c3, COUNT(*) FILTER (WHERE "stars" = 4) AS c4,
      COUNT(*) FILTER (WHERE "stars" = 5) AS c5,
      COUNT(*) FILTER (WHERE "comment" IS NOT NULL AND "commentStatus" = 'visible') AS cc,
      COUNT(*) AS total
    FROM "Review"
    WHERE "tutorId" = ANY(${tutorIds}) AND "path" = ${path}::"Path" AND "status" = 'visible'
    GROUP BY "tutorId"`;
  for (const r of rows) {
    out.set(r.tutorId, {
      ratingCount: Number(r.rc),
      ratingSum: Number(r.rs),
      counts: [Number(r.c1), Number(r.c2), Number(r.c3), Number(r.c4), Number(r.c5)],
      commentCount: Number(r.cc),
      reviewCount: Number(r.total),
    });
  }
  return out;
}

/** Average stars and count per tutor on one path (ratings never cross paths), for cards and Match me. */
export async function ratings(tutorIds: string[], path: Path) {
  const stats = await ratingStats(tutorIds, path);
  return new Map(
    [...stats].filter(([, s]) => s.ratingCount > 0).map(([id, s]) => [id, { avg: s.ratingSum / s.ratingCount, count: s.ratingCount }]),
  );
}

// ─── The tutor's response (decision Q1) ─────────────────────────────────────

async function reviewOf(tutorId: string, reviewId: string) {
  const r = await db.review.findUnique({ where: { id: reviewId }, include: { session: { select: { threadId: true } } } });
  if (!r || r.tutorId !== tutorId) throw new UserError("You can only respond to reviews of your own sessions.");
  if (r.status !== "visible") throw new UserError("This review was hidden by a moderator.");
  return r;
}

/** "✓ Accepted by {Tutor}": once, and it can't be undone. */
export async function acceptReview(tutorId: string, reviewId: string, now = new Date()) {
  const r = await reviewOf(tutorId, reviewId);
  if (!r.acceptedAt) await db.review.updateMany({ where: { id: r.id, acceptedAt: null }, data: { acceptedAt: now } });
  return { toast: "Review accepted" };
}

export const replySchema = z.string().trim().min(1, "Write a reply").max(REVIEW_MAX, `Keep it under ${REVIEW_MAX} characters`);

/** The tutor's one public reply; posting again edits it. Personal details are removed, as in comments. */
export async function replyToReview(tutorId: string, reviewId: string, raw: string, now = new Date()) {
  const text = replySchema.parse(raw);
  const r = await reviewOf(tutorId, reviewId);
  const reply = scrub(text);
  await db.$transaction(async (tx) => {
    await tx.review.update({ where: { id: r.id }, data: { reply: reply.text, replyOriginal: reply.original, replyAt: r.reply ? r.replyAt : now } });
    if (reply.flags.length) {
      await tx.report.create({
        data: { automatic: true, sessionId: r.sessionId, threadId: r.session.threadId, reviewId: r.id, path: r.path, againstUserId: tutorId, reason: contactReason("reply", reply.flags, !!reply.original) },
      });
    }
  });
  const edited = !!r.reply;
  return { toast: reply.original ? "Reply posted. We removed contact details from it." : edited ? "Reply updated" : "Reply posted" };
}

export async function deleteReply(tutorId: string, reviewId: string) {
  const r = await reviewOf(tutorId, reviewId);
  if (!r.reply) throw new UserError("There's no reply to delete.");
  await db.review.update({ where: { id: r.id }, data: { reply: null, replyOriginal: null, replyAt: null } });
  return { toast: "Reply deleted" };
}

/** Job: "{Tutor} replied to your review", 15 minutes after the first reply (the unread-chat timing), once. */
export async function emailReviewReplies(now = new Date(), delayMinutes = 15) {
  const due = await db.review.findMany({
    where: { reply: { not: null }, replyStatus: "visible", status: "visible", replyEmailedAt: null, replyAt: { lte: new Date(now.getTime() - delayMinutes * MIN) } },
    include: { session: { include: { subject: true, tutor: { select: { name: true } }, learner: { select: { email: true } } } } },
  });
  let sent = 0;
  for (const r of due) {
    const { count } = await db.review.updateMany({ where: { id: r.id, replyEmailedAt: null }, data: { replyEmailedAt: now } });
    if (!count) continue;
    await sendEmailSafely(
      reviewReplyEmail({
        to: r.session.learner.email,
        tutorName: displayName(r.session.tutor.name),
        subject: r.session.subject.name,
        reply: r.reply!,
        url: `${appUrl()}/sessions/${r.session.threadId}`,
      }),
    );
    sent++;
  }
  return { sent };
}

// ─── Reports and moderation ─────────────────────────────────────────────────

export const reportReviewSchema = z.object({ reason: z.string().trim().max(500).optional() });

/**
 * "Report review" (SPEC_REVIEWS §2 rule 7): to school staff for school reviews, to Trust & Safety for independent
 * ones. Tutors can report reviews of themselves but never delete them. One open report per person per review.
 */
export async function reportReview(userId: string, reviewId: string, raw: z.input<typeof reportReviewSchema> = {}) {
  const { reason } = reportReviewSchema.parse(raw);
  const r = await db.review.findUnique({ where: { id: reviewId }, include: { session: { select: { threadId: true } } } });
  if (!r || r.status !== "visible") throw new UserError("That review isn't available.");
  const open = await db.report.findFirst({ where: { reviewId: r.id, reporterId: userId, status: "new" } });
  if (open) throw new UserError("You've already reported this review.");
  await db.report.create({
    data: {
      reporterId: userId,
      againstUserId: r.learnerId,
      sessionId: r.sessionId,
      threadId: r.session.threadId,
      reviewId: r.id,
      path: r.path,
      reason: `Review reported${userId === r.tutorId ? " by the tutor" : ""}${reason ? `: ${reason}` : ""}`,
    },
  });
  return { toast: r.path === "school" ? "Thanks. School staff will look at it." : "Thanks. TierUp's Trust & Safety team will look at it." };
}

export const reviewActionSchema = z.enum(["hide_comment", "hide_review", "hide_reply", "restore"]);
export type ReviewAction = z.infer<typeof reviewActionSchema>;

/**
 * A moderator hides the comment, the whole review or the tutor's reply, or restores all of it. Callers check who
 * may moderate this review: school staff (moderation.ts) or Trust & Safety (trust-safety.ts).
 */
export async function applyReviewAction(reviewId: string, action: ReviewAction) {
  const data =
    action === "hide_comment"
      ? { commentStatus: "hidden" as const }
      : action === "hide_review"
        ? { status: "hidden" as const }
        : action === "hide_reply"
          ? { replyStatus: "hidden" as const }
          : { status: "visible" as const, commentStatus: "visible" as const, replyStatus: "visible" as const };
  await db.review.update({ where: { id: reviewId }, data });
  return {
    toast: { hide_comment: "Comment hidden", hide_review: "Review hidden", hide_reply: "Reply hidden", restore: "Review restored" }[action],
  };
}

/** What moderators see of a reported review: the label (not the name), and the original text alongside what's shown. */
export function reviewForModerators(r: ReviewRow | null) {
  if (!r) return null;
  return {
    id: r.id,
    stars: r.stars,
    tags: r.tags,
    reviewerLabel: r.reviewerLabel,
    comment: r.comment,
    commentOriginal: r.commentOriginal,
    commentHidden: r.commentStatus === "hidden",
    hidden: r.status === "hidden",
    reply: r.reply,
    replyOriginal: r.replyOriginal,
    replyHidden: r.replyStatus === "hidden",
  };
}
