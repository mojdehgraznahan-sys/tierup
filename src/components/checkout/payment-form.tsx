"use client";

import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { testPayAction } from "@/app/test-pay-actions";

let stripePromise: Promise<Stripe | null> | null = null;
const getStripe = () => (stripePromise ??= loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? ""));

/**
 * Screen 2h's "Pay with": Stripe's Payment Element (card, Google Pay, Apple Pay and whatever else
 * is turned on in the Stripe Dashboard). Card details go straight to Stripe, never to TierUp.
 */
export function PaymentForm(props: {
  clientSecret: string;
  returnUrl: string;
  totalLabel: string;
  /** The button's words, e.g. "Pay $1.00 booking fee & book" (default "Pay $X"). */
  payLabel?: string;
  /** Payments run on the in-memory fake (no Stripe key, never production): a one-click test payment. */
  testPay?: { sessionId: string } | { payToken: string };
}) {
  const label = props.payLabel ?? `Pay ${props.totalLabel}`;
  if (props.testPay) return <TestPay by={props.testPay} returnUrl={props.returnUrl} label={label} />;
  if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
    return <p className="muted m-0 text-sm">Payments aren&apos;t set up on this server (NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is missing).</p>;
  }
  return (
    <Elements
      stripe={getStripe()}
      options={{
        clientSecret: props.clientSecret,
        appearance: {
          theme: "flat",
          variables: { colorPrimary: "#9b2d75", fontFamily: "Barlow, system-ui, sans-serif", borderRadius: "0px" },
        },
      }}
    >
      <Inner returnUrl={props.returnUrl} label={label} />
    </Elements>
  );
}

function Inner({ returnUrl, label }: { returnUrl: string; label: string }) {
  const stripe = useStripe();
  const elements = useElements();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    if (!stripe || !elements) return;
    setPending(true);
    setError(null);
    // A bank's extra check (3-D Secure) opens in a pop-up; nothing leaves the page.
    const { error } = await stripe.confirmPayment({ elements, confirmParams: { return_url: returnUrl }, redirect: "if_required" });
    if (error) {
      setPending(false);
      setError(error.message ?? "The payment didn't go through. Try again.");
      return;
    }
    window.location.href = returnUrl;
  }

  return (
    <div className="flex flex-col gap-3.5">
      <span className="field-label">Pay with · secured by Stripe</span>
      <PaymentElement options={{ layout: "accordion" }} />
      {error && (
        <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-sm text-accent-2-800">
          {error}
        </p>
      )}
      <Button variant="primary" className="w-full py-3 text-base" disabled={!stripe || pending} onClick={pay}>
        {pending ? "Paying…" : label}
      </Button>
    </div>
  );
}

/** Test mode (no Stripe): pays the fake charge in one click, then returns like Stripe would. */
function TestPay({ by, returnUrl, label }: { by: { sessionId: string } | { payToken: string }; returnUrl: string; label: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 border border-divider bg-accent-100 px-3 py-2 text-[13px]">Test mode: payments aren&apos;t connected to Stripe, so no card is charged.</p>
      {error && (
        <p role="alert" className="m-0 text-sm text-accent-2-800">
          {error}
        </p>
      )}
      <Button
        variant="primary"
        className="w-full py-3 text-base"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          const result = await testPayAction(by);
          if (!result.ok) {
            setPending(false);
            setError(result.error);
            return;
          }
          window.location.href = returnUrl;
        }}
      >
        {pending ? "Paying…" : `${label} (test mode)`}
      </Button>
    </div>
  );
}
