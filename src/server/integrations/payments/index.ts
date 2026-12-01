import "server-only";
import { FakePaymentsProvider } from "./fake";
import type { PaymentsProvider } from "./types";

export type { ChargeStatus, IdCheckStatus, PaymentsEvent, PaymentsProvider, PayoutAccountStatus } from "./types";

let provider: PaymentsProvider | null = null;
const shared = globalThis as unknown as { __tierupFakePayments?: FakePaymentsProvider };

/** Stripe when STRIPE_SECRET_KEY is set; otherwise the in-memory fake (dev without keys, tests). */
export async function getPayments(): Promise<PaymentsProvider> {
  if (provider) return provider;
  if (process.env.STRIPE_SECRET_KEY) {
    const { StripePaymentsProvider } = await import("./stripe");
    provider = new StripePaymentsProvider();
  } else {
    // One fake per server process (the dev server loads this module in more than one bundle).
    provider = shared.__tierupFakePayments ??= new FakePaymentsProvider();
  }
  return provider;
}

/** Test mode: payments use the in-memory fake (no Stripe key) and this isn't production. */
export async function paymentsTestMode() {
  return process.env.NODE_ENV !== "production" && (await getPayments()).name === "fake";
}

/** Tests swap in their own provider. */
export function setPayments(p: PaymentsProvider | null) {
  provider = p;
}
