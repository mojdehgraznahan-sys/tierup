"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { updateOfferingsAction } from "@/app/(app)/dashboard/setup/actions";
import { Button, Field } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";

type Offerings = { volunteerOn: boolean; paidOn: boolean; payDirectOn: boolean; payStripeOn: boolean; rateCents: number | null };
type Change = { volunteerOn?: boolean; paidOn?: boolean; payDirectOn?: boolean; payStripeOn?: boolean; rateCents?: number };

const STRIPE_TAG = { none: "Not set up", pending: "⏳ Setting up", ready: "✓ Ready" } as const;

/**
 * Wireframe 2p: "You offer" (volunteer sessions, paid sessions at $X/hr, Edit rate) and, when paid is on, "Get paid"
 * (directly, through TierUp with Stripe, the Stripe status). Changes apply to new bookings only. The server refuses
 * turning off the last offering or the last way to get paid (the messages come back as errors).
 */
export function OfferingsBar(props: {
  offerings: Offerings;
  stripeStatus: "none" | "pending" | "ready";
  /** STRIPE_CONNECT=on: the Stripe option exists. */
  stripeConnect: boolean;
  minRateCents: number;
}) {
  const router = useRouter();
  const flash = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [askRate, setAskRate] = useState(false);
  const [rate, setRate] = useState(props.offerings.rateCents ? String(props.offerings.rateCents / 100) : "");
  const o = props.offerings;

  function save(change: Change) {
    setError(null);
    startTransition(async () => {
      const result = await updateOfferingsAction(change);
      if (!result.ok) return setError(result.error);
      setAskRate(false);
      flash(result.toast);
      router.refresh();
    });
  }

  function togglePaid() {
    if (!o.paidOn && !o.rateCents) return setAskRate(true);
    save({ paidOn: !o.paidOn });
  }

  function saveRate() {
    const cents = Math.round(Number(rate) * 100);
    if (!rate.trim() || !Number.isInteger(Number(rate)) || cents <= 0) return setError("Enter a whole-dollar rate.");
    save({ rateCents: cents, ...(o.paidOn ? {} : { paidOn: true }) });
  }

  const box = "radio flex-row items-center gap-2 text-sm";
  return (
    <div className="card gap-3 p-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <b className="text-sm">You offer</b>
        <label className={box}>
          <input type="checkbox" checked={o.volunteerOn} disabled={pending} onChange={() => save({ volunteerOn: !o.volunteerOn })} />
          <span className="dot rounded-sm" />
          Volunteer sessions (free)
        </label>
        <label className={box}>
          <input type="checkbox" checked={o.paidOn} disabled={pending} onChange={togglePaid} />
          <span className="dot rounded-sm" />
          {o.rateCents ? `Paid sessions · $${o.rateCents / 100}/hr` : "Paid sessions"}
        </label>
        <button type="button" className="text-[13px] underline" onClick={() => setAskRate((v) => !v)} disabled={pending}>
          Edit rate
        </button>
      </div>
      {askRate && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Hourly rate (USD)" htmlFor="offer-rate">
            <input
              id="offer-rate"
              className="input w-[120px]"
              type="number"
              inputMode="numeric"
              min={props.minRateCents / 100}
              step={1}
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </Field>
          <Button variant="primary" disabled={pending} onClick={saveRate}>
            {o.paidOn ? "Save rate" : "Turn on paid sessions"}
          </Button>
          <Button variant="ghost" disabled={pending} onClick={() => setAskRate(false)}>
            Cancel
          </Button>
        </div>
      )}
      {o.paidOn && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-divider pt-3">
          <b className="text-sm">Get paid</b>
          <label className={box}>
            <input type="checkbox" checked={o.payDirectOn} disabled={pending} onChange={() => save({ payDirectOn: !o.payDirectOn })} />
            <span className="dot rounded-sm" />
            Directly, parent to parent
          </label>
          {props.stripeConnect && (
            <>
              <label className={box}>
                <input type="checkbox" checked={o.payStripeOn} disabled={pending} onChange={() => save({ payStripeOn: !o.payStripeOn })} />
                <span className="dot rounded-sm" />
                Through TierUp (Stripe)
              </label>
              {o.payStripeOn && (
                <span className={`tag ${props.stripeStatus === "ready" ? "tag-accent" : "tag-neutral"}`}>{STRIPE_TAG[props.stripeStatus]}</span>
              )}
              {o.payStripeOn && props.stripeStatus !== "ready" && (
                <Link href="/dashboard/setup/payout" className="text-[13px]">
                  {props.stripeStatus === "none" ? "Start Stripe setup" : "Finish Stripe setup"}
                </Link>
              )}
            </>
          )}
        </div>
      )}
      <span className="muted text-xs">Changes apply to new bookings only.{props.stripeConnect ? " Stripe setup never blocks volunteer or direct sessions." : ""}</span>
      {error && (
        <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-sm text-accent-2-800">
          {error}
        </p>
      )}
    </div>
  );
}
