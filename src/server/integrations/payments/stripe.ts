import "server-only";
import Stripe from "stripe";
import type { IdCheckStatus, PaymentsEvent, PaymentsProvider, PayoutAccountStatus } from "./types";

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

  parseWebhook(body: string, signature: string): PaymentsEvent {
    const event = this.verify(body, signature);
    // Snapshot (v1) events from connected accounts; the v2 account sends "v2.core.account..." thin events to a separate destination.
    if (event.type === "account.updated" || event.type === "account.external_account.created" || event.type === "account.external_account.updated") {
      return { id: event.id, type: "account.updated", accountId: event.account ?? (event.data.object as { id: string }).id };
    }
    if (event.type.startsWith("identity.verification_session.")) {
      return { id: event.id, type: "identity.updated", sessionId: (event.data.object as Stripe.Identity.VerificationSession).id };
    }
    return { id: event.id, type: "ignored", stripeType: event.type };
  }
}
