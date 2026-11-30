import "server-only";
import Stripe from "stripe";
import type { ChargeStatus, IdCheckStatus, PaymentsEvent, PaymentsProvider, PayoutAccountStatus } from "./types";

/**
 * Stripe sends your own account's events (ID checks, payments) and connected accounts' events
 * (tutor payout accounts) through separate destinations, each with its own signing secret.
 */
export function webhookSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  return [env.STRIPE_WEBHOOK_SECRET, env.STRIPE_CONNECT_WEBHOOK_SECRET].map((s) => s?.trim()).filter((s): s is string => !!s);
}

export class StripePaymentsProvider implements PaymentsProvider {
  readonly name = "stripe" as const;
  private stripe: Stripe;

  constructor(secretKey = process.env.STRIPE_SECRET_KEY!) {
    this.stripe = new Stripe(secretKey);
  }

  // Connected accounts use Stripe's Accounts v2 API (v1 account creation is closed to new platforms).
  // The "recipient" configuration fits separate charges and transfers: TierUp charges the learner,
  // then transfers the tutor's share once the session is confirmed.
  async createPayoutAccount(opts: { email: string; tutorId: string }) {
    const account = await this.stripe.v2.core.accounts.create({
      contact_email: opts.email,
      dashboard: "express",
      identity: { country: "us", entity_type: "individual" },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
      defaults: { responsibilities: { fees_collector: "application", losses_collector: "application" } },
      metadata: { tutorId: opts.tutorId },
    });
    return account.id;
  }

  async payoutOnboardingUrl(opts: { accountId: string; refreshUrl: string; returnUrl: string }) {
    const link = await this.stripe.v2.core.accountLinks.create({
      account: opts.accountId,
      use_case: { type: "account_onboarding", account_onboarding: { refresh_url: opts.refreshUrl, return_url: opts.returnUrl } },
    });
    return link.url;
  }

  async payoutAccountStatus(accountId: string): Promise<PayoutAccountStatus> {
    const [v2, v1] = await Promise.all([
      this.stripe.v2.core.accounts.retrieve(accountId, { include: ["configuration.recipient", "requirements"] }),
      // The v1 view of the same account lists the bank account or debit card it pays out to.
      this.stripe.accounts.retrieve(accountId),
    ]);
    const balance = v2.configuration?.recipient?.capabilities?.stripe_balance;
    const ext = v1.external_accounts?.data.find((x) => x.default_for_currency) ?? v1.external_accounts?.data[0];
    return {
      payoutsEnabled: balance?.stripe_transfers?.status === "active" && (!balance.payouts || balance.payouts.status === "active"),
      detailsSubmitted: !!v1.details_submitted,
      last4: ext?.last4 ?? null,
      kind: ext ? (ext.object === "card" ? "card" : "bank") : null,
    };
  }

  private verify(body: string, signature: string): Stripe.Event {
    let lastError: unknown = new Error("No webhook secret configured");
    for (const secret of webhookSecrets()) {
      try {
        return this.stripe.webhooks.constructEvent(body, signature, secret);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  async createIdCheck(opts: { tutorId: string; returnUrl: string }) {
    const session = await this.stripe.identity.verificationSessions.create({
      type: "document",
      options: { document: { require_matching_selfie: true } },
      metadata: { tutorId: opts.tutorId },
      return_url: opts.returnUrl,
    });
    return { id: session.id, url: session.url! };
  }

  async idCheckStatus(sessionId: string): Promise<IdCheckStatus> {
    const s = await this.stripe.identity.verificationSessions.retrieve(sessionId);
    if (s.status === "verified") return "verified";
    // "requires_input" after an attempt means the check failed (they can try again).
    if (s.status === "canceled" || (s.status === "requires_input" && s.last_error)) return "failed";
    return "pending";
  }

  async createCharge(opts: { sessionId: string; amountCents: number; description: string; receiptEmail: string }) {
    const pi = await this.stripe.paymentIntents.create(
      {
        amount: opts.amountCents,
        currency: "usd",
        // Which methods show is set in the Stripe Dashboard (Settings › Payment methods): keep it to
        // cards, Google Pay and Apple Pay (and PayPal once available). No redirect-based methods here,
        // so the payment finishes on TierUp's checkout page.
        automatic_payment_methods: { enabled: true, allow_redirects: "never" },
        description: opts.description,
        receipt_email: opts.receiptEmail,
        transfer_group: opts.sessionId,
        metadata: { sessionId: opts.sessionId },
      },
      { idempotencyKey: `charge-${opts.sessionId}` },
    );
    return { id: pi.id, clientSecret: pi.client_secret! };
  }

  async chargeStatus(chargeId: string): Promise<ChargeStatus> {
    const pi = await this.stripe.paymentIntents.retrieve(chargeId);
    if (pi.status === "succeeded") return "succeeded";
    if (pi.status === "processing") return "processing";
    if (pi.status === "canceled") return "canceled";
    // An attempt was declined; the learner can try another method until the hold runs out.
    if (pi.status === "requires_payment_method" && pi.last_payment_error) return "failed";
    return "pending";
  }

  async chargeClientSecret(chargeId: string) {
    return (await this.stripe.paymentIntents.retrieve(chargeId)).client_secret!;
  }

  async cancelCharge(chargeId: string) {
    const pi = await this.stripe.paymentIntents.retrieve(chargeId);
    if (["requires_payment_method", "requires_confirmation", "requires_action", "requires_capture"].includes(pi.status)) {
      await this.stripe.paymentIntents.cancel(chargeId);
    }
  }

  async receiptUrl(chargeId: string) {
    const pi = await this.stripe.paymentIntents.retrieve(chargeId, { expand: ["latest_charge"] });
    const charge = pi.latest_charge;
    return charge && typeof charge !== "string" ? charge.receipt_url : null;
  }

  async refundCharge(chargeId: string, opts: { key: string; amountCents?: number }) {
    await this.stripe.refunds.create({ payment_intent: chargeId, ...(opts.amountCents ? { amount: opts.amountCents } : {}) }, { idempotencyKey: opts.key });
  }

  async transferShare(opts: { chargeId: string; destination: string; amountCents: number; group: string; key: string }) {
    const pi = await this.stripe.paymentIntents.retrieve(opts.chargeId);
    const charge = typeof pi.latest_charge === "string" ? pi.latest_charge : pi.latest_charge?.id;
    if (!charge) throw new Error(`No charge on ${opts.chargeId}`);
    const transfer = await this.stripe.transfers.create(
      { amount: opts.amountCents, currency: "usd", destination: opts.destination, source_transaction: charge, transfer_group: opts.group },
      { idempotencyKey: opts.key },
    );
    return transfer.id;
  }

  async instantPayout(opts: { accountId: string; amountCents: number; key: string }) {
    await this.stripe.payouts.create({ amount: opts.amountCents, currency: "usd", method: "instant" }, { stripeAccount: opts.accountId, idempotencyKey: opts.key });
  }

  parseWebhook(body: string, signature: string): PaymentsEvent {
    const event = this.verify(body, signature);
    // Snapshot (v1) events from connected accounts; the v2 account sends "v2.core.account..." thin events to a separate destination.
    if (event.type === "account.updated" || event.type === "account.external_account.created" || event.type === "account.external_account.updated") {
      return { id: event.id, type: "account.updated", accountId: event.account ?? (event.data.object as { id: string }).id };
    }
    if (event.type.startsWith("identity.verification_session.")) {
      return { id: event.id, type: "identity.updated", sessionId: (event.data.object as Stripe.Identity.VerificationSession).id };
    }
    if (event.type.startsWith("payment_intent.")) {
      return { id: event.id, type: "payment.updated", paymentId: (event.data.object as Stripe.PaymentIntent).id };
    }
    return { id: event.id, type: "ignored", stripeType: event.type };
  }
}
