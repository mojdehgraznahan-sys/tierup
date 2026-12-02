"use server";

import { redirect } from "next/navigation";
import type { z } from "zod";
import { toActionResult } from "@/server/errors";
import { requireOnboarded } from "@/server/policies/session";
import { cancelCheckout, startCheckout, type checkoutSchema } from "@/server/services/independent-booking";

/** Picking a time holds it and opens checkout; a volunteer booking is confirmed at once (no payment). */
export async function startCheckoutAction(input: z.input<typeof checkoutSchema>) {
  const user = await requireOnboarded(["learner"]);
  const result = await toActionResult(() => startCheckout(user.id, input));
  if (!result.ok) return result;
  redirect(result.volunteer ? `/booked/${result.sessionId}` : `/checkout/${result.sessionId}`);
}

/** "Change": release the held time and go back to the times. */
export async function cancelCheckoutAction(sessionId: string) {
  const user = await requireOnboarded(["learner"]);
  const { tutorId } = await cancelCheckout(user.id, sessionId);
  redirect(tutorId ? `/tutors/${tutorId}/book?path=independent` : "/find?path=independent");
}
