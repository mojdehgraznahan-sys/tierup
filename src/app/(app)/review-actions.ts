"use server";

import { revalidatePath } from "next/cache";
import { toActionResult } from "@/server/errors";
import { requireOnboarded } from "@/server/policies/session";
import { requirePathScope } from "@/server/scope";
import { acceptReview, deleteReply, replyToReview, reportReview, reviewsFor } from "@/server/services/reviews";

// Ratings and reviews (handoff v3, R3): the profile's "Show all", "Report review", and the tutor's Accept and Reply.

/** The next page of a tutor's reviews on the viewer's active path (school staff: the school path). */
export async function moreReviewsAction(tutorId: string, cursor: string) {
  const user = await requireOnboarded(["learner", "tutor", "staff"]);
  const path = user.roles.includes("staff") ? "school" : (await requirePathScope(user)).path;
  return toActionResult(() => reviewsFor(tutorId, path, { cursor, take: 10, viewerId: user.id }));
}

export async function reportReviewAction(reviewId: string, reason?: string) {
  const user = await requireOnboarded(["learner", "tutor", "staff"]);
  return toActionResult(() => reportReview(user.id, reviewId, { reason }));
}

export async function acceptReviewAction(reviewId: string) {
  const user = await requireOnboarded(["tutor"]);
  const result = await toActionResult(() => acceptReview(user.id, reviewId));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function replyReviewAction(reviewId: string, reply: string) {
  const user = await requireOnboarded(["tutor"]);
  const result = await toActionResult(() => replyToReview(user.id, reviewId, reply));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function deleteReplyAction(reviewId: string) {
  const user = await requireOnboarded(["tutor"]);
  const result = await toActionResult(() => deleteReply(user.id, reviewId));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
