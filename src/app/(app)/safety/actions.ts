"use server";

import { revalidatePath } from "next/cache";
import { toActionResult } from "@/server/errors";
import { requireOnboarded } from "@/server/policies/session";
import * as ts from "@/server/services/trust-safety";

async function run<T extends { toast: string }>(fn: (actor: { id: string; roles: Awaited<ReturnType<typeof requireOnboarded>>["roles"] }) => Promise<T>) {
  const actor = await requireOnboarded(["trust_safety"]);
  const result = await toActionResult(() => fn(actor));
  revalidatePath("/safety");
  return result;
}

export async function refundFullAction(sessionId: string) {
  return run((a) => ts.decideReview(a, sessionId, { decision: "refund_full" }));
}
export async function refundPartialAction(sessionId: string, amountCents: number) {
  return run((a) => ts.decideReview(a, sessionId, { decision: "refund_partial", amountCents }));
}
export async function releaseAction(sessionId: string) {
  return run((a) => ts.decideReview(a, sessionId, { decision: "release" }));
}
/** Directly paid No-show/Problem cases: a confirmed no-show refunds the $1 booking fee. */
export async function confirmNoShowAction(sessionId: string) {
  return run((a) => ts.decideDirectCase(a, sessionId, "confirm_no_show"));
}
export async function closeDirectCaseAction(sessionId: string) {
  return run((a) => ts.decideDirectCase(a, sessionId, "close"));
}
export async function refundFeeAction(sessionId: string) {
  return run((a) => ts.refundFeeFromSafety(a, sessionId));
}
export async function removeInstructionsAction(reportId: string) {
  return run((a) => ts.removeInstructionsFromSafety(a, reportId));
}
/** Volunteer No-show/Problem cases: no money, just whether the hours count. */
export async function countHoursAction(sessionId: string) {
  return run((a) => ts.decideVolunteerCase(a, sessionId, "count_hours"));
}
export async function noHoursAction(sessionId: string) {
  return run((a) => ts.decideVolunteerCase(a, sessionId, "no_hours"));
}
export async function dismissReportAction(id: string) {
  return run((a) => ts.dismissSafetyReport(a, id));
}
export async function warnAction(id: string) {
  return run((a) => ts.warnFromSafety(a, id));
}
export async function pauseAction(id: string) {
  return run((a) => ts.pauseFromSafety(a, id));
}
export async function unpauseAction(id: string) {
  return run((a) => ts.unpauseFromSafety(a, id));
}
export async function hideProfileAction(id: string) {
  return run((a) => ts.hideProfileFromSafety(a, id));
}
export async function unhideProfileAction(id: string) {
  return run((a) => ts.unhideProfileFromSafety(a, id));
}
export async function verifyIdAction(tutorId: string) {
  return run((a) => ts.decideIdCheck(a, tutorId, "verify"));
}
export async function rejectIdAction(tutorId: string) {
  return run((a) => ts.decideIdCheck(a, tutorId, "reject"));
}

/** A reported independent review: hide the comment, the review or the reply, or restore it. */
export async function moderateReviewAction(id: string, action: Parameters<typeof ts.moderateReviewFromSafety>[2]) {
  return run((a) => ts.moderateReviewFromSafety(a, id, action));
}
