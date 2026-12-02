"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";
import type { PayoutSchedule } from "@prisma/client";
import { toActionResult } from "@/server/errors";
import { requireOnboarded } from "@/server/policies/session";
import * as setup from "@/server/services/independent-setup";

async function run<T extends object>(fn: (userId: string) => Promise<T>) {
  const user = await requireOnboarded(["tutor"]);
  const result = await toActionResult(() => fn(user.id));
  if (result.ok) revalidatePath("/dashboard", "layout");
  return result;
}

export async function saveRatesAction(input: z.input<typeof setup.ratesSchema>) {
  return run((id) => setup.saveRates(id, input));
}
/** Returns Stripe's onboarding URL to open, or (under 18) the parent's email we sent the link to. */
export async function startPayoutAction(input: z.input<typeof setup.payoutSchema>) {
  return run((id) => setup.startPayoutSetup(id, input));
}
export async function savePayoutScheduleAction(schedule: PayoutSchedule) {
  return run((id) => setup.savePayoutSchedule(id, schedule));
}
export async function startIdCheckAction() {
  return run((id) => setup.startIdCheck(id));
}
export async function saveMeetAction(input: z.input<typeof setup.meetSchema>) {
  return run((id) => setup.saveMeetSettings(id, input));
}

/** Dashboard "You teach as: Paid | Volunteer". Applies to new bookings only. */
export async function setModeAction(input: z.input<typeof setup.modeSchema>) {
  return run((id) => setup.setMode(id, input));
}
