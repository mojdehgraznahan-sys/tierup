import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PaymentForm } from "@/components/checkout/payment-form";
import { checkoutNotes, CheckoutSummary, totalLabel } from "@/components/checkout/summary";
import { Card, Tag } from "@/components/ui/primitives";
import { requireOnboarded } from "@/server/policies/session";
import { checkoutView, clientSecretFor, syncPayment } from "@/server/services/independent-booking";
import { paymentsTestMode } from "@/server/integrations/payments";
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

  const direct = v.payMethod === "direct";
  const paid = direct ? ["confirmed", "completed", "no_show"].includes(v.status) : v.paymentStatus === "held" || v.paymentStatus === "captured";
  const feeCents = v.bookingFeeCents;
  // Paid: the confirmation page (the Meet, or the library with directions and check-in).
  if (paid && v.status === "confirmed") redirect(`/booked/${v.id}`);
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
        {paid && (
          <Tag tone="accent" className="self-start">
            {direct ? (feeCents ? `✓ ${totalLabel(feeCents)} booking fee paid` : "✓ Booked") : `✓ Paid · ${totalLabel(v.totalCents)}`}
          </Tag>
        )}
        <h1 className="m-0">
          {paid ? `You're booked with ${v.tutorName}` : v.parentPays ? "Waiting for your parent" : direct ? "Pay the booking fee" : "Pay for your session"}
        </h1>
        {paid && (
          <span className="muted">
            {v.when} · {v.subjectName}
          </span>
        )}
      </div>

      {v.status === "cancelled" && (
        <p className="m-0 border border-divider bg-accent-100 px-3 py-2 text-sm">
          This booking was released{v.paymentStatus === "refunded" ? " and your payment refunded" : ""}.{" "}
          <Link href={`/tutors/${v.tutorId}/book?path=independent`}>Pick another time</Link>
        </p>
      )}

      <CheckoutSummary v={v} change={change} />

      {direct && !paid && (
        <p className="m-0 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
          You&apos;ll pay {v.tutorName}&apos;s family directly.{" "}
          {v.parentPays
            ? `Their payment instructions go to your parent after they approve${feeCents ? " and pay the booking fee" : ""}.`
            : "Their payment instructions show here, and arrive by email, once you've paid the booking fee."}{" "}
          TierUp doesn&apos;t handle or refund direct payments.
        </p>
      )}
      {v.awaitingPayment && !v.parentPays && (
        <PayNow learnerId={user.id} sessionId={v.id} total={v.totalCents} payLabel={direct ? `Pay ${totalLabel(v.totalCents)} booking fee & book` : undefined} />
      )}
      {(v.awaitingPayment || v.awaitingApproval) && v.parentPays && (
        <Card className="gap-2 p-5">
          <span className="kicker">My parent approves paid bookings</span>
          <p className="m-0 text-sm">
            We sent {v.parentEmail ?? "your parent"} a link to approve and pay. The time is held for you until{" "}
            {v.holdUntil}.
          </p>
        </Card>
      )}

      <div className="muted flex flex-col gap-1 text-[13px]">
        {checkoutNotes(v.online, direct, feeCents).map((n) => (
          <p key={n} className="m-0">
            {n}
          </p>
        ))}
      </div>
    </div>
  );
}

async function PayNow({ learnerId, sessionId, total, payLabel }: { learnerId: string; sessionId: string; total: number; payLabel?: string }) {
  const clientSecret = await clientSecretFor({ learnerId, sessionId });
  if (!clientSecret) return null;
  return (
    <Card className="gap-3 p-5">
      <span className="kicker">Pay with</span>
      <PaymentForm
        clientSecret={clientSecret}
        returnUrl={`${appUrl()}/checkout/${sessionId}?paid=1`}
        totalLabel={totalLabel(total)}
        payLabel={payLabel}
        testPay={(await paymentsTestMode()) ? { sessionId } : undefined}
      />
    </Card>
  );
}
