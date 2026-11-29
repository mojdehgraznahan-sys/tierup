import "server-only";
import { FakePaymentsProvider } from "./fake";
import type { PaymentsProvider } from "./types";

export type { ChargeStatus, IdCheckStatus, PaymentsEvent, PaymentsProvider, PayoutAccountStatus } from "./types";

let provider: PaymentsProvider | null = null;

/** Stripe when STRIPE_SECRET_KEY is set; otherwise the in-memory fake (dev without keys, tests). */
export async function getPayments(): Promise<PaymentsProvider> {
  if (provider) return provider;
  if (process.env.STRIPE_SECRET_KEY) {
    const { StripePaymentsProvider } = await import("./stripe");
    provider = new StripePaymentsProvider();
  } else {
    provider = new FakePaymentsProvider();
  }
  return provider;
}

/** Tests swap in their own provider. */
export function setPayments(p: PaymentsProvider | null) {
  provider = p;
}
