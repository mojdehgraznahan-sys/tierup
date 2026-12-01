"use server";

import { db } from "@/server/db";
import { getPayments, paymentsTestMode } from "@/server/integrations/payments";
import type { FakePaymentsProvider } from "@/server/integrations/payments/fake";
import { requireOnboarded } from "@/server/policies/session";

/**
 * Test mode only (no Stripe key, not production): marks the session's fake charge as paid, as if the payer
 * finished Stripe's form. Local runs and the end-to-end tests use it; with a Stripe key it refuses.
 */
export async function testPayAction(by: { sessionId: string } | { payToken: string }) {
  if (!(await paymentsTestMode())) return { ok: false as const, error: "Test payments are off." };
  const where =
    "payToken" in by ? { payToken: by.payToken } : { id: by.sessionId, learnerId: (await requireOnboarded(["learner"])).id, payToken: null };
  const session = await db.tutoringSession.findFirst({ where: { ...where, status: "requested", paymentStatus: "pending" } });
  if (!session?.paymentRef) return { ok: false as const, error: "Nothing to pay." };
  ((await getPayments()) as FakePaymentsProvider).pay(session.paymentRef);
  return { ok: true as const };
}
