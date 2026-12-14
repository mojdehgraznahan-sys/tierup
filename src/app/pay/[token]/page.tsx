import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicHeader } from "@/components/app/public-header";
import { PaymentForm } from "@/components/checkout/payment-form";
import { checkoutNotes, CheckoutSummary, totalLabel } from "@/components/checkout/summary";
import { Card, Tag } from "@/components/ui/primitives";
import { acknowledgeDirect, checkoutView, clientSecretFor, syncPayment } from "@/server/services/independent-booking";
import { readPayInstructions } from "@/server/services/pay-instructions";
import { Button } from "@/components/ui/primitives";
import { redirect } from "next/navigation";
import { paymentsTestMode } from "@/server/integrations/payments";

export const metadata: Metadata = { title: "Approve a booking", robots: { index: false } };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ paid?: string }> };

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";

/** A parent approves and pays for an under-18 learner's independent session (link from email). */
export default async function ParentPayPage({ params, searchParams }: Props) {
  const { token } = await params;
  let v = await checkoutView({ payToken: token });
  if (!v) notFound();
  if ((await searchParams).paid) {
    await syncPayment(v.id).catch(() => null);
    v = (await checkoutView({ payToken: token }))!;
  }
  const direct = v.payMethod === "direct";
  // Direct: booked once the fee is paid, or (no fee) once the parent approved. Stripe: once paid.
  const paid = direct ? ["confirmed", "completed", "no_show"].includes(v.status) : v.paymentStatus === "held" || v.paymentStatus === "captured";
  const feeCents = v.bookingFeeCents;
  const clientSecret = v.awaitingPayment ? await clientSecretFor({ payToken: token }) : null;
  // Direct, once booked: the tutor's family's payment instructions, for this parent only (every read is logged).
  const instructions = direct && paid ? await readPayInstructions({ kind: "learner_parent", payToken: token }, v.tutorId) : null;

  async function acknowledge() {
    "use server";
    await acknowledgeDirect(token);
    redirect(`/pay/${token}`);
  }

  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <PublicHeader />
      <div className="mx-auto flex max-w-[560px] flex-col gap-5 pt-6">
        <div className="flex flex-col gap-1">
          <span className="kicker">{direct ? "Approve a booking" : "Approve a payment"}</span>
          <h1 className="m-0 text-[34px] sm:text-[40px]">{v.learnerName} wants to book a session</h1>
        </div>
        {paid && (
          <p className="m-0 flex flex-wrap items-center gap-2 text-sm">
            <Tag tone="accent">{direct ? (feeCents ? `✓ ${totalLabel(feeCents)} booking fee paid` : "✓ Approved") : `✓ Paid · ${totalLabel(v.totalCents)}`}</Tag>
            Thank you. {v.learnerName} is booked{v.online ? ", and the Google Meet link is on its way" : ` at ${v.where}`}.
          </p>
        )}
        {v.status === "cancelled" && (
          <p className="m-0 border border-divider bg-accent-100 px-3 py-2 text-sm">
            This request has expired or was cancelled.{v.paymentStatus === "refunded" ? " The payment was refunded." : " Nothing was charged."}
          </p>
        )}
        {paid && v.place && (
          <Card className="gap-2 p-5">
            <span className="kicker">Where they meet</span>
            <span className="card-title">{v.place.name}</span>
            <span className="card-meta">Public library · in the open study area or a booked study room</span>
            {v.checkIn && (
              <div className="flex flex-col gap-0.5 text-sm">
                <span>{v.checkIn.learner ? `${v.learnerName} checked in at ${v.checkIn.learner}` : `${v.learnerName} hasn't checked in yet`}</span>
                <span>{v.checkIn.tutor ? `${v.tutorName} checked in at ${v.checkIn.tutor}` : `${v.tutorName} hasn't checked in yet`}</span>
                {!(v.checkIn.learner && v.checkIn.tutor) && (
                  <span className="muted text-xs">Check-in opens 15 minutes before the start. Keep this link to see it.</span>
                )}
              </div>
            )}
            <a href={v.place.directionsUrl} target="_blank" rel="noreferrer" className="self-start text-[13px]">
              Directions
            </a>
          </Card>
        )}
        {v.review && (
          <Card className="gap-1.5 p-5">
            <span className="kicker">{v.learnerName}&apos;s review of this session</span>
            {v.review.stars ? (
              <span role="img" aria-label={`${v.review.stars} out of 5 stars`} className="tracking-[2px] text-accent-700">
                {"★".repeat(v.review.stars)}
                {"☆".repeat(5 - v.review.stars)}
              </span>
            ) : (
              <span className="muted text-xs">Comment only</span>
            )}
            {v.review.tags.length > 0 && <span className="muted text-xs">{v.review.tags.join(" · ")}</span>}
            {v.review.comment && <span className="text-sm">&ldquo;{v.review.comment}&rdquo;</span>}
            <span className="muted text-xs">
              Shown on {v.tutorName}&apos;s profile as &ldquo;{v.review.reviewerLabel}&rdquo;, never by name.
              {v.review.hidden ? " TierUp's safety team hid part of it." : ""}
            </span>
          </Card>
        )}
        <CheckoutSummary v={v} />
        {instructions && (
          <Card blueprint className="gap-2 p-5">
            <span className="kicker">How to pay {v.tutorName}&apos;s family</span>
            {instructions.text ? (
              <p className="m-0 text-base font-semibold">{instructions.text}</p>
            ) : (
              <p className="m-0 text-sm">
                {instructions.removed ? "TierUp's safety team removed these instructions. Contact TierUp before paying." : "Not added yet."}
              </p>
            )}
            <span className="muted text-xs">
              Pay {totalLabel(v.priceCents)} for the session as arranged between your families. TierUp doesn&apos;t handle or refund direct payments.
              These instructions are only shown to you, not to {v.learnerName}.
            </span>
          </Card>
        )}
        {direct && (v.awaitingPayment || v.awaitingApproval) && !v.directAcked && (
          <Card className="gap-3 p-5">
            <span className="kicker">{feeCents ? "Before you pay the booking fee" : "Approve this booking"}</span>
            <p className="m-0 text-sm">
              {v.learnerName} chose to pay {v.tutorName}&apos;s family directly ({totalLabel(v.priceCents)}, by Venmo, Zelle or cash).{" "}
              {feeCents
                ? `You'll see their payment instructions after you pay TierUp's ${totalLabel(feeCents)} booking fee.`
                : "You'll see their payment instructions once you approve."}
            </p>
            <form action={acknowledge} className="flex flex-col gap-3">
              <label className="radio items-start text-sm">
                <input type="checkbox" name="ack" required />
                <span className="dot mt-[3px] rounded-sm" />
                {v.learnerName} and I understand this payment is between our families.
              </label>
              <Button type="submit" variant="primary" className="self-start">
                {feeCents ? "Continue" : "Approve booking"}
              </Button>
            </form>
          </Card>
        )}
        {clientSecret && (
          <Card className="gap-3 p-5">
            <span className="kicker">Pay with</span>
            <PaymentForm
              clientSecret={clientSecret}
              returnUrl={`${appUrl()}/pay/${token}?paid=1`}
              totalLabel={totalLabel(v.totalCents)}
              payLabel={direct ? `Pay ${totalLabel(v.totalCents)} booking fee & book` : undefined}
              testPay={(await paymentsTestMode()) ? { payToken: token } : undefined}
            />
          </Card>
        )}
        <div className="muted flex flex-col gap-1 text-[13px]">
          {checkoutNotes(v.online, direct, feeCents).map((n) => (
            <p key={n} className="m-0">
              {n}
            </p>
          ))}
          <p className="m-0">Didn&apos;t expect this? Ignore it and the time is released. Nothing is charged.</p>
        </div>
      </div>
    </main>
  );
}
