import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import type { PaymentsEvent } from "@/server/integrations/payments";
import { syncIdCheck, syncPayoutAccount } from "@/server/services/independent-setup";
import { syncPayment } from "@/server/services/independent-booking";

/**
 * Applies a verified Stripe event once. Stripe retries and may deliver twice, so the event ID is
 * recorded first; a duplicate is skipped. If handling fails, the record is removed so a retry runs.
 */
export async function handlePaymentsEvent(event: PaymentsEvent): Promise<"handled" | "duplicate" | "ignored"> {
  try {
    await db.stripeEvent.create({ data: { id: event.id, type: event.type === "ignored" ? event.stripeType : event.type } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "duplicate";
    throw err;
  }
  try {
    if (event.type === "account.updated") {
      const profile = await db.independentTutorProfile.findFirst({ where: { payoutAccountRef: event.accountId } });
      if (profile) await syncPayoutAccount(profile.tutorId);
      return "handled";
    }
    if (event.type === "identity.updated") {
      const profile = await db.independentTutorProfile.findFirst({ where: { idVerificationRef: event.sessionId } });
      if (profile) await syncIdCheck(profile.tutorId);
      return "handled";
    }
    if (event.type === "payment.updated") {
      // A session's own payment (Stripe) or a direct booking's $1 fee.
      const session = await db.tutoringSession.findFirst({ where: { OR: [{ paymentRef: event.paymentId }, { bookingFeeRef: event.paymentId }] } });
      if (session) await syncPayment(session.id);
      return "handled";
    }
    return "ignored";
  } catch (err) {
    await db.stripeEvent.delete({ where: { id: event.id } }).catch(() => {});
    throw err;
  }
}
