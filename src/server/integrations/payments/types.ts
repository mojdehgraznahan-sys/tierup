// Payments for the independent path (Stripe Connect Express + Stripe Identity).
// TierUp never stores bank or card details: only Stripe's account and session IDs.

export type PayoutAccountStatus = {
  /** Stripe can pay out to this account (details submitted, bank or debit card added). */
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  /** Last 4 of the default bank account or debit card, when Stripe shares it. */
  last4: string | null;
  kind: "bank" | "card" | null;
};

export type IdCheckStatus = "pending" | "verified" | "failed";

/** The webhook events TierUp acts on, already verified and reduced to what we need. */
export type PaymentsEvent =
  | { id: string; type: "account.updated"; accountId: string }
  | { id: string; type: "identity.updated"; sessionId: string }
  | { id: string; type: "ignored"; stripeType: string };

export interface PaymentsProvider {
  readonly name: "fake" | "stripe";
  /** A new Express account for a tutor (or the parent who holds it). Returns the account ID. */
  createPayoutAccount(opts: { email: string; tutorId: string }): Promise<string>;
  /** Stripe-hosted onboarding (single-use, short-lived link). */
  payoutOnboardingUrl(opts: { accountId: string; refreshUrl: string; returnUrl: string }): Promise<string>;
  payoutAccountStatus(accountId: string): Promise<PayoutAccountStatus>;
  /** Stripe Identity: document plus selfie. Returns the session ID and its hosted URL. */
  createIdCheck(opts: { tutorId: string; returnUrl: string }): Promise<{ id: string; url: string }>;
  idCheckStatus(sessionId: string): Promise<IdCheckStatus>;
  /** Verifies a webhook signature and parses the event; throws if it isn't from Stripe. */
  parseWebhook(body: string, signature: string): PaymentsEvent;
}
