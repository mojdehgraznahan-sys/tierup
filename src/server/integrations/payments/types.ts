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

/** A learner's charge: "succeeded" means the money is in TierUp's Stripe balance, held until confirmed. */
export type ChargeStatus = "pending" | "processing" | "succeeded" | "failed" | "canceled";

/** The webhook events TierUp acts on, already verified and reduced to what we need. */
export type PaymentsEvent =
  | { id: string; type: "account.updated"; accountId: string }
  | { id: string; type: "identity.updated"; sessionId: string }
  | { id: string; type: "payment.updated"; paymentId: string }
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
  /**
   * A charge for a session (separate charges and transfers: the money stays in TierUp's balance
   * until the session is confirmed, then the tutor's share is transferred). `sessionId` is the
   * idempotency key and transfer group, so a retry never charges twice.
   */
  createCharge(opts: { sessionId: string; amountCents: number; description: string; receiptEmail: string }): Promise<{ id: string; clientSecret: string }>;
  chargeStatus(chargeId: string): Promise<ChargeStatus>;
  /** The secret the browser's payment form needs to finish this charge. */
  chargeClientSecret(chargeId: string): Promise<string>;
  /** Cancels an unpaid charge (a released hold). No-op if it already failed or was canceled. */
  cancelCharge(chargeId: string): Promise<void>;
  /** Stripe's hosted receipt for a succeeded charge, when there is one. */
  receiptUrl(chargeId: string): Promise<string | null>;
  /** Refunds a succeeded charge (all of it, or `amountCents`). Idempotent per `key`. */
  refundCharge(chargeId: string, opts: { key: string; amountCents?: number }): Promise<void>;
  /**
   * Sends a tutor's share of one session's charge to their payout account. Tied to that charge
   * (source transaction), so it can go before the funds settle. Idempotent per `key`.
   */
  transferShare(opts: { chargeId: string; destination: string; amountCents: number; group: string; key: string }): Promise<string>;
  /** Debit-card tutors: ask Stripe to pay the account's balance out instantly (best effort). */
  instantPayout(opts: { accountId: string; amountCents: number; key: string }): Promise<void>;
  /** Verifies a webhook signature and parses the event; throws if it isn't from Stripe. */
  parseWebhook(body: string, signature: string): PaymentsEvent;
}
