"use server";

import { revalidatePath } from "next/cache";
import { UserError, toActionResult } from "@/server/errors";
import { requireOnboarded } from "@/server/policies/session";
import { logHours, unlogHours } from "@/server/services/hours";
import { passRequest, respondToRequest } from "@/server/services/requests";
import { resendApprovalRequest } from "@/server/services/approval-notifications";
import { requirePathScope } from "@/server/scope";
import { saveTutorProfile } from "@/server/services/tutor-profile";
import { reviewAgainAfterEdit } from "@/server/services/tutor-review";
import type { TutorProfileInput } from "@/lib/validation/tutor-profile";

/** Dashboard › Edit profile: saves the profile for the active path (the builder is the same as at sign-up). */
export async function saveProfileAction(input: TutorProfileInput) {
  const user = await requireOnboarded(["tutor"]);
  const { path, held } = await requirePathScope(user);
  const result = await toActionResult(async () => {
    if (!held.includes(path)) throw new UserError("You don't tutor on this path yet. Add it in Settings first.");
    await saveTutorProfile(user.id, path, input);
    // Not approved yet: the edit puts them back in Trust & Safety's queue.
    if (path === "independent" && (await reviewAgainAfterEdit(user.id))) return { toast: "Profile saved. TierUp's safety team will look at it again." };
    return { toast: "Profile saved" };
  });
  if (result.ok) {
    revalidatePath("/dashboard");
    revalidatePath(`/tutors/${user.id}`);
  }
  return result;
}

export async function setHoursLoggedAction(sessionId: string, logged: boolean) {
  const user = await requireOnboarded(["tutor"]);
  const result = await toActionResult(() => (logged ? logHours(user.id, sessionId) : unlogHours(user.id, sessionId)));
  revalidatePath("/dashboard");
  return result;
}

export async function replyToRequestAction(requestId: string, message: string) {
  const user = await requireOnboarded(["tutor"]);
  const result = await toActionResult(async () => {
    await respondToRequest(user.id, requestId, message);
    return { toast: "Reply sent. They can book a time with you from it." };
  });
  if (result.ok) revalidatePath("/dashboard");
  return result;
}

export async function passRequestAction(requestId: string) {
  const user = await requireOnboarded(["tutor"]);
  const result = await toActionResult(async () => {
    await passRequest(user.id, requestId);
    return { toast: "Passed" };
  });
  if (result.ok) revalidatePath("/dashboard");
  return result;
}

export async function resendApprovalAction(tutorSubjectId: string) {
  const user = await requireOnboarded(["tutor"]);
  const result = await toActionResult(() => resendApprovalRequest(user.id, tutorSubjectId));
  revalidatePath("/dashboard");
  return result;
}
