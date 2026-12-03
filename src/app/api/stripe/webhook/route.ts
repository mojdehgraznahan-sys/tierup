import { NextResponse, type NextRequest } from "next/server";
import { getPayments } from "@/server/integrations/payments";
import { handlePaymentsEvent } from "@/server/services/stripe-webhooks";

export const dynamic = "force-dynamic";

/** POST /api/stripe/webhook: account.updated and identity.verification_session.* from Stripe. */
export async function POST(req: NextRequest) {
  // Without Stripe (decided 2026-12-02: family-to-family payments only), there's nothing to receive.
  if (!process.env.STRIPE_SECRET_KEY) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  const body = await req.text();
  let event;
  try {
    event = (await getPayments()).parseWebhook(body, signature);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  try {
    const result = await handlePaymentsEvent(event);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    console.error("Stripe webhook failed", event.id, err);
    // 500 makes Stripe retry later.
    return NextResponse.json({ error: "Handler failed" }, { status: 500 });
  }
}
