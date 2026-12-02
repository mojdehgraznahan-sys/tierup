import "server-only";
import { FakePaymentsProvider } from "./fake";
import type { PaymentsProvider } from "./types";

export type { ChargeStatus, IdCheckStatus, PaymentsEvent, PaymentsProvider, PayoutAccountStatus } from "./types";

let provider: PaymentsProvider | null = null;
const shared = globalThis as unknown as { __tierupFakePayments?: FakePaymentsProvider };

/**
 * Stripe when STRIPE_SECRET_KEY is set; otherwise the in-memory fake (dev without keys, tests). Production never
 * falls back to the fake: a missing key is an error, not test payments.
 */
export async function getPayments(): Promise<PaymentsProvider> {
  if (provider) return provider;
  if (process.env.STRIPE_SECRET_KEY) {
    const { StripePaymentsProvider } = await import("./stripe");
    provider = new StripePaymentsProvider();
  } else if (process.env.NODE_ENV === "production" && process.env.ALLOW_FAKE_PAYMENTS !== "true") {
    throw new Error("Payments need STRIPE_SECRET_KEY in production.");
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
