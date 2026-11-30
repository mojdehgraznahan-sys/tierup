import type { ChargeStatus, IdCheckStatus, PaymentsEvent, PaymentsProvider, PayoutAccountStatus } from "./types";

/** In-memory stand-in for local development and tests. Tests drive it through the public fields. */
export class FakePaymentsProvider implements PaymentsProvider {
  readonly name = "fake" as const;
  accounts = new Map<string, PayoutAccountStatus & { email: string; tutorId: string }>();
  idChecks = new Map<string, IdCheckStatus>();
  charges = new Map<string, { sessionId: string; amountCents: number; status: ChargeStatus; receiptEmail: string; refundedCents?: number }>();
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
  async createCharge(opts: { sessionId: string; amountCents: number; receiptEmail: string }) {
    const existing = [...this.charges].find(([, c]) => c.sessionId === opts.sessionId);
    if (existing) return { id: existing[0], clientSecret: `${existing[0]}_secret` };
    const id = `pi_fake_${++this.n}`;
    this.charges.set(id, { ...opts, status: "pending" });
    return { id, clientSecret: `${id}_secret` };
  }
  async chargeStatus(chargeId: string) {
    return this.charges.get(chargeId)?.status ?? "failed";
  }
  async chargeClientSecret(chargeId: string) {
    return `${chargeId}_secret`;
  }
  async cancelCharge(chargeId: string) {
    const c = this.charges.get(chargeId);
    if (c && c.status !== "succeeded") c.status = "canceled";
  }
  async receiptUrl(chargeId: string) {
    return this.charges.get(chargeId)?.status === "succeeded" ? `https://pay.stripe.test/receipts/${chargeId}` : null;
  }
  async refundCharge(chargeId: string, opts: { amountCents?: number }) {
    const c = this.charges.get(chargeId)!;
    c.refundedCents = opts.amountCents ?? c.amountCents;
  }
  transfers: { id: string; chargeId: string; destination: string; amountCents: number; group: string; key: string }[] = [];
  instantPayouts: { accountId: string; amountCents: number }[] = [];
  /** Test helper: make the next transfers fail. */
  failTransfers = false;
  async transferShare(opts: { chargeId: string; destination: string; amountCents: number; group: string; key: string }) {
    if (this.failTransfers) throw new Error("Insufficient funds in the platform balance");
    const existing = this.transfers.find((t) => t.key === opts.key);
    if (existing) return existing.id;
    const id = `tr_fake_${++this.n}`;
    this.transfers.push({ id, ...opts });
    return id;
  }
  async instantPayout(opts: { accountId: string; amountCents: number }) {
    this.instantPayouts.push(opts);
  }
  /** Test helper: the payer completed checkout. */
  pay(chargeId: string) {
    this.charges.get(chargeId)!.status = "succeeded";
  }
  parseWebhook(body: string, signature: string): PaymentsEvent {
    if (signature !== "fake-signature") throw new Error("Bad signature");
    return JSON.parse(body) as PaymentsEvent;
  }
}
