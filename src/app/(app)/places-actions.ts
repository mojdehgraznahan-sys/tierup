"use server";

import { toActionResult } from "@/server/errors";
import { requireUser } from "@/server/policies/session";
import { librariesNear, type nearbyQuery } from "@/server/services/places";
import type { z } from "zod";

/**
 * Libraries within 10 miles of a ZIP code (PLAN-nearby-libraries.md §9). Signed-in users only (onboarding
 * included). The ZIP code isn't stored.
 */
export async function findLibrariesAction(query: z.input<typeof nearbyQuery>) {
  const user = await requireUser();
  return toActionResult(async () => ({ result: await librariesNear(user.id, query) }));
}
