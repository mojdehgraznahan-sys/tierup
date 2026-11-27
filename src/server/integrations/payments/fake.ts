import type { IdCheckStatus, PaymentsEvent, PaymentsProvider, PayoutAccountStatus } from "./types";

/** In-memory stand-in for local development and tests. Tests drive it through the public fields. */
export class FakePaymentsProvider implements PaymentsProvider {
  readonly name = "fake" as const;
  accounts = new Map<string, PayoutAccountStatus & { email: string; tutorId: string }>();
  idChecks = new Map<string, IdCheckStatus>();
  private n = 0;

  async createPayoutAccount(opts: { email: string; tutorId: string }) {
    const id = `acct_fake_${++this.n}`;
    this.accounts.set(id, { ...opts, payoutsEnabled: false, detailsSubmitted: false, last4: null, kind: null });
    return id;
  }
  async payoutOnboardingUrl(opts: { accountId: string; returnUrl: string }) {
    return `${opts.returnUrl}${opts.returnUrl.includes("?") ? "&" : "?"}fake_onboarding=${opts.accountId}`;
  }
  async payoutAccountStatus(accountId: string) {
    const a = this.accounts.get(accountId);
    if (!a) throw new Error(`No fake account ${accountId}`);
    return { payoutsEnabled: a.payoutsEnabled, detailsSubmitted: a.detailsSubmitted, last4: a.last4, kind: a.kind };
  }
  /** Test helper: the person finished Stripe's onboarding. */
  completeOnboarding(accountId: string, kind: "bank" | "card" = "bank", last4 = "4821") {
    const a = this.accounts.get(accountId)!;
    Object.assign(a, { payoutsEnabled: true, detailsSubmitted: true, kind, last4 });
  }
  async createIdCheck(opts: { returnUrl: string }) {
    const id = `vs_fake_${++this.n}`;
    this.idChecks.set(id, "pending");
    return { id, url: `${opts.returnUrl}${opts.returnUrl.includes("?") ? "&" : "?"}fake_id=${id}` };
  }
  async idCheckStatus(sessionId: string) {
    return this.idChecks.get(sessionId) ?? "pending";
  }
  parseWebhook(body: string, signature: string): PaymentsEvent {
    if (signature !== "fake-signature") throw new Error("Bad signature");
    return JSON.parse(body) as PaymentsEvent;
  }
}
