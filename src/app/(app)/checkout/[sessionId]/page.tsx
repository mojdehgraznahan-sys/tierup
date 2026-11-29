import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PaymentForm } from "@/components/checkout/payment-form";
import { CHECKOUT_NOTES, CheckoutSummary, totalLabel } from "@/components/checkout/summary";
import { Card, Tag } from "@/components/ui/primitives";
import { requireOnboarded } from "@/server/policies/session";
import { checkoutView, clientSecretFor, syncPayment } from "@/server/services/independent-booking";
import { cancelCheckoutAction } from "../actions";

export const metadata: Metadata = { title: "Pay for your session" };

type Props = { params: Promise<{ sessionId: string }>; searchParams: Promise<{ paid?: string }> };

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";

/** Screen 2h: slot, price breakdown and payment. Under 18, the parent pays from their own link. */
export default async function CheckoutPage({ params, searchParams }: Props) {
  const user = await requireOnboarded(["learner"]);
  const { sessionId } = await params;
  // Back from Stripe (or a bank's extra check): read the payment now rather than waiting for the webhook.
  if ((await searchParams).paid) await syncPayment(sessionId).catch(() => null);
  const v = await checkoutView({ learnerId: user.id, sessionId });
  if (!v) notFound();

  const paid = v.paymentStatus === "held" || v.paymentStatus === "captured";
  const change = v.awaitingPayment ? (
    <form action={cancelCheckoutAction.bind(null, v.id)}>
      <button type="submit" className="btn btn-ghost px-0 text-[13px]">
        Change
      </button>
    </form>
  ) : null;

  return (
    <div className="flex max-w-[560px] flex-col gap-5 pt-8 pb-12">
      <div className="flex flex-col gap-1">
        <span className="kicker">Independent session</span>
        <h1 className="m-0">{paid ? "You're booked" : v.parentPays ? "Waiting for your parent" : "Pay for your session"}</h1>
      </div>

      {paid && (
        <p className="m-0 flex flex-wrap items-center gap-2 text-sm">
          <Tag tone="accent">✓ Paid · {totalLabel(v.totalCents)}</Tag>
          The Google Meet link will be sent to you and {v.tutorName} before the session.
        </p>
      )}
      {v.status === "cancelled" && (
        <p className="m-0 border border-divider bg-accent-100 px-3 py-2 text-sm">
          This booking was released{v.paymentStatus === "refunded" ? " and your payment refunded" : ""}.{" "}
          <Link href={`/tutors/${v.tutorId}/book?path=independent`}>Pick another time</Link>
        </p>
      )}

      <CheckoutSummary v={v} change={change} />

      {v.awaitingPayment && !v.parentPays && <PayNow learnerId={user.id} sessionId={v.id} total={v.totalCents} />}
      {v.awaitingPayment && v.parentPays && (
        <Card className="gap-2 p-5">
          <span className="kicker">My parent approves payments</span>
          <p className="m-0 text-sm">
            We sent {v.parentEmail ?? "your parent"} a link to approve and pay. The time is held for you until{" "}
            {v.holdUntil}.
          </p>
        </Card>
      )}

      <div className="muted flex flex-col gap-1 text-[13px]">
        {CHECKOUT_NOTES.map((n) => (
          <p key={n} className="m-0">
            {n}
          </p>
        ))}
      </div>
    </div>
  );
}

async function PayNow({ learnerId, sessionId, total }: { learnerId: string; sessionId: string; total: number }) {
  const clientSecret = await clientSecretFor({ learnerId, sessionId });
  if (!clientSecret) return null;
  return (
    <Card className="gap-3 p-5">
      <span className="kicker">Pay with</span>
      <PaymentForm clientSecret={clientSecret} returnUrl={`${appUrl()}/checkout/${sessionId}?paid=1`} totalLabel={totalLabel(total)} />
    </Card>
  );
}
