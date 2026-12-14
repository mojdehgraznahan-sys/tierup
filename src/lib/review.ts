import { z } from "zod";
import { DEFAULT_TZ } from "@/lib/windows";

// Ratings and reviews (handoff v3, SPEC_REVIEWS; PLAN.md §2). Shared by the review form (client) and
// src/server/services/reviews.ts (server).

export const REVIEW_TAGS = ["Explained clearly", "Patient", "On time", "Prepared"] as const;
export type ReviewTag = (typeof REVIEW_TAGS)[number];

/** The word for each star level, 1 to 5. */
export const STAR_WORDS = ["Poor", "Fair", "Good", "Great", "Excellent"] as const;

/** Comments and tutor replies: at most this many characters, after trimming. */
export const REVIEW_MAX = 500;

/** Ratings at or below this go privately to school staff or Trust & Safety as well. */
export const LOW_RATING = 2;

/** The average shows once a tutor has this many star ratings (decision Q3). */
export const MIN_RATINGS = 3;

/** The profile shows this many reviews, then "Show all {n} reviews". */
export const REVIEWS_SHOWN = 3;

/** Learners can edit or delete their review for this long after posting (decision Q2). */
export const EDIT_DAYS = 7;

/** "4 stars: Great". */
export function starLabel(n: number): string {
  return `${n} star${n === 1 ? "" : "s"}: ${STAR_WORDS[n - 1]}`;
}

/**
 * The review fields. Each is optional; `hasReview()` says whether anything was filled in. An empty comment
 * counts as none.
 */
export const reviewFields = z.object({
  stars: z.number().int().min(1, "Stars go from 1 to 5").max(5, "Stars go from 1 to 5").nullish(),
  tags: z
    .array(z.enum(REVIEW_TAGS))
    .max(REVIEW_TAGS.length)
    .default([])
    .transform((t) => [...new Set(t)]),
  comment: z
    .string()
    .trim()
    .max(REVIEW_MAX, `Keep it under ${REVIEW_MAX} characters`)
    .nullish()
    .transform((c) => c || null),
});
export type ReviewFields = z.output<typeof reviewFields>;

/** At least one of stars, tags or a comment (SPEC_REVIEWS §2 rule 2). */
export function hasReview(r: { stars?: number | null; tags?: readonly string[]; comment?: string | null }): boolean {
  return !!r.stars || (r.tags?.length ?? 0) > 0 || !!r.comment?.trim();
}

/**
 * How the reviewer is shown, fixed when posted (decision Q8): "10th grader · Algebra II · Oct". Learners with
 * no grade (past high school, independent path): "College student · Calculus · Oct". Never a name.
 */
export function reviewerLabel(grade: number | null | undefined, subject: string, at: Date): string {
  const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: DEFAULT_TZ }).format(at);
  return [grade ? `${grade}th grader` : "College student", subject, month].join(" · ");
}

/** Whether the learner can still edit or delete their review. */
export function reviewEditable(createdAt: Date, now = new Date()): boolean {
  return now.getTime() - createdAt.getTime() < EDIT_DAYS * 86400000;
}

export type RatingStats = {
  /** Star ratings only (comment-only and tags-only reviews don't count). */
  ratingCount: number;
  ratingSum: number;
  /** Index 0 is 1★ … index 4 is 5★. */
  counts: [number, number, number, number, number];
  commentCount: number;
  /** Every visible review, with or without stars. */
  reviewCount: number;
};

export const emptyStats = (): RatingStats => ({ ratingCount: 0, ratingSum: 0, counts: [0, 0, 0, 0, 0], commentCount: 0, reviewCount: 0 });

/** The average to show, or null before MIN_RATINGS ratings. */
export function shownAverage(s: Pick<RatingStats, "ratingCount" | "ratingSum">): number | null {
  return s.ratingCount >= MIN_RATINGS ? s.ratingSum / s.ratingCount : null;
}
