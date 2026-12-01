"use server";

import { signIn } from "@/auth";
import { safeCallbackPath } from "@/server/policies/rules";

/**
 * "Continue with Google" from inside the app (onboarding's Path step, Settings › Add the independent path). Signed in,
 * Auth.js links the Google login to this account, then comes back to `next`.
 */
export async function continueWithGoogleAction(next: string) {
  await signIn("google", { redirectTo: safeCallbackPath(next) ?? "/start" });
}
