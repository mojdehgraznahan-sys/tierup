import Stripe from "stripe";
import { afterEach, describe, expect, it } from "vitest";
import { StripePaymentsProvider } from "@/server/integrations/payments/stripe";

const stripe = new Stripe("sk_test_unused");
const sign = (body: string, secret: string) => stripe.webhooks.generateTestHeaderString({ payload: body, secret });

afterEach(() => {
  process.env.STRIPE_WEBHOOK_SECRET = "";
  process.env.STRIPE_CONNECT_WEBHOOK_SECRET = "";
});

describe("Stripe webhook signatures", () => {
  it("accepts events signed by either destination's secret, and nothing else", () => {
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_account";
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = "whsec_connect";
    const p = new StripePaymentsProvider("sk_test_unused");
    const identity = JSON.stringify({ id: "evt_1", object: "event", type: "identity.verification_session.verified", data: { object: { id: "vs_1" } } });
    const account = JSON.stringify({ id: "evt_2", object: "event", type: "account.updated", account: "acct_1", data: { object: { id: "acct_1" } } });
    expect(p.parseWebhook(identity, sign(identity, "whsec_account"))).toEqual({ id: "evt_1", type: "identity.updated", sessionId: "vs_1" });
    expect(p.parseWebhook(account, sign(account, "whsec_connect"))).toEqual({ id: "evt_2", type: "account.updated", accountId: "acct_1" });
    expect(() => p.parseWebhook(account, sign(account, "whsec_someone_else"))).toThrow();
  });
});
