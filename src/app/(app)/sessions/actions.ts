"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { toActionResult } from "@/server/errors";
import { requireOnboarded } from "@/server/policies/session";
import { cancelSession, confirmSession, saveTutorNotes, tutorWrapUp, type confirmSchema, type tutorWrapUpSchema } from "@/server/services/lifecycle";
import { sendMessage } from "@/server/services/messaging";
import { notAFit } from "@/server/services/independent-sessions";
import { checkIn } from "@/server/services/checkin";
import { addMicClip, stopTranscribing } from "@/server/services/transcripts";
import { UserError } from "@/server/errors";
import { deleteReview, editReview } from "@/server/services/reviews";
import type { reviewFields } from "@/lib/review";

export async function sendMessageAction(threadId: string, body: string) {
  const user = await requireOnboarded(["learner", "tutor"]);
  return toActionResult(async () => ({ message: await sendMessage(user, threadId, body) }));
}

export async function confirmSessionAction(sessionId: string, input: z.input<typeof confirmSchema>) {
  const user = await requireOnboarded(["learner"]);
  const result = await toActionResult(() => confirmSession(user.id, sessionId, input));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function tutorWrapUpAction(sessionId: string, input: z.input<typeof tutorWrapUpSchema>) {
  const user = await requireOnboarded(["tutor"]);
  const result = await toActionResult(() => tutorWrapUp(user.id, sessionId, input));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function cancelSessionAction(sessionId: string, reason?: string) {
  const user = await requireOnboarded(["learner", "tutor"]);
  const result = await toActionResult(() => cancelSession(user.id, sessionId, { reason }));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** Independent first session: "Not a fit" in the first 15 minutes refunds it. */
export async function notAFitAction(sessionId: string) {
  const user = await requireOnboarded(["learner"]);
  const result = await toActionResult(() => notAFit(user.id, sessionId));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function saveTutorNotesAction(sessionId: string, notes: string) {
  const user = await requireOnboarded(["tutor"]);
  return toActionResult(() => saveTutorNotes(user.id, sessionId, notes));
}

/** One ~30 s audio clip from the session page's mic capture; transcribed and discarded. */
export async function uploadTranscriptClipAction(sessionId: string, form: FormData) {
  const user = await requireOnboarded(["learner", "tutor"]);
  return toActionResult(async () => {
    const clip = form.get("clip");
    if (!(clip instanceof Blob)) throw new UserError("No audio in that clip.");
    const startedAt = new Date(Number(form.get("startedAt")) || Date.now());
    return addMicClip(user.id, sessionId, Buffer.from(await clip.arrayBuffer()), clip.type || "audio/webm", startedAt);
  });
}

export async function stopTranscribingAction(sessionId: string) {
  const user = await requireOnboarded(["learner", "tutor"]);
  const result = await toActionResult(() => stopTranscribing(user.id, sessionId));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** In person: "I'm here: check in". */
export async function checkInAction(sessionId: string) {
  const user = await requireOnboarded(["learner", "tutor"]);
  const result = await toActionResult(() => checkIn(user.id, sessionId));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** The learner edits their review (7 days). */
export async function editReviewAction(reviewId: string, input: z.input<typeof reviewFields>) {
  const user = await requireOnboarded(["learner"]);
  const result = await toActionResult(() => editReview(user.id, reviewId, input));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** The learner deletes their review (7 days). */
export async function deleteReviewAction(reviewId: string) {
  const user = await requireOnboarded(["learner"]);
  const result = await toActionResult(() => deleteReview(user.id, reviewId));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
