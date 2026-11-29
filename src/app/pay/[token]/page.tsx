import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicHeader } from "@/components/app/public-header";
import { PaymentForm } from "@/components/checkout/payment-form";
import { CHECKOUT_NOTES, CheckoutSummary, totalLabel } from "@/components/checkout/summary";
import { Card, Tag } from "@/components/ui/primitives";
import { checkoutView, clientSecretFor, syncPayment } from "@/server/services/independent-booking";

export const metadata: Metadata = { title: "Approve a payment", robots: { index: false } };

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
  const paid = v.paymentStatus === "held" || v.paymentStatus === "captured";
  const clientSecret = v.awaitingPayment ? await clientSecretFor({ payToken: token }) : null;

  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <PublicHeader />
      <div className="mx-auto flex max-w-[560px] flex-col gap-5 pt-6">
        <div className="flex flex-col gap-1">
          <span className="kicker">Approve a payment</span>
          <h1 className="m-0 text-[34px] sm:text-[40px]">{v.learnerName} wants to book a session</h1>
        </div>
        {paid && (
          <p className="m-0 flex flex-wrap items-center gap-2 text-sm">
            <Tag tone="accent">✓ Paid · {totalLabel(v.totalCents)}</Tag>
            Thank you. {v.learnerName} is booked, and the Google Meet link is on its way.
          </p>
        )}
        {v.status === "cancelled" && (
          <p className="m-0 border border-divider bg-accent-100 px-3 py-2 text-sm">
            This request has expired or was cancelled.{v.paymentStatus === "refunded" ? " The payment was refunded." : " Nothing was charged."}
          </p>
        )}
        <CheckoutSummary v={v} />
        {clientSecret && (
          <Card className="gap-3 p-5">
            <span className="kicker">Pay with</span>
            <PaymentForm clientSecret={clientSecret} returnUrl={`${appUrl()}/pay/${token}?paid=1`} totalLabel={totalLabel(v.totalCents)} />
          </Card>
        )}
        <div className="muted flex flex-col gap-1 text-[13px]">
          {CHECKOUT_NOTES.map((n) => (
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
