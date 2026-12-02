"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setModeAction } from "@/app/(app)/dashboard/setup/actions";
import { Button, Field } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";

/**
 * "You teach as: Paid | Volunteer" (wireframe 2p). Switching changes new bookings only. Switching to paid
 * without Stripe ready keeps the tutor listed as a volunteer and sends them to finish Stripe setup.
 */
export function ModeSwitch(props: { mode: "paid" | "volunteer"; paidPending: boolean; rateCents: number | null; minRateCents: number }) {
  const router = useRouter();
  const flash = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [askRate, setAskRate] = useState(false);
  const [rate, setRate] = useState(props.rateCents ? String(props.rateCents / 100) : "");

  function choose(mode: "paid" | "volunteer", rateCents?: number) {
    setError(null);
    if (mode === props.mode && !props.paidPending) return;
    if (mode === "paid" && !props.rateCents && rateCents === undefined) return setAskRate(true);
    startTransition(async () => {
      const result = await setModeAction({ mode, ...(rateCents ? { rateCents } : {}) });
      if (!result.ok) return setError(result.error);
      setAskRate(false);
      flash(result.toast);
      if (result.stripeNeeded) router.push("/dashboard/setup");
      else router.refresh();
    });
  }

  const shown = props.paidPending ? "paid" : props.mode;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span id="mode-label" className="font-semibold">
          You teach as:
        </span>
        <div className="seg" role="radiogroup" aria-labelledby="mode-label">
          {(
            [
              ["paid", "Paid"],
              ["volunteer", "Volunteer"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="seg-opt">
              <input type="radio" name="teach-mode" checked={shown === value} disabled={pending} onChange={() => choose(value)} />
              {label}
            </label>
          ))}
        </div>
        <span className="muted text-[13px]">Switching changes new bookings only.</span>
      </div>
      {askRate && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Hourly rate (USD)" htmlFor="switch-rate">
            <input
              id="switch-rate"
              className="input w-[120px]"
              type="number"
              inputMode="numeric"
              min={props.minRateCents / 100}
              step={1}
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </Field>
          <Button
            variant="primary"
            disabled={pending}
            onClick={() => {
              const cents = Math.round(Number(rate) * 100);
              if (!rate.trim() || !Number.isInteger(Number(rate)) || cents <= 0) return setError("Enter a whole-dollar rate.");
              choose("paid", cents);
            }}
          >
            Tutor for pay
          </Button>
          <Button variant="ghost" disabled={pending} onClick={() => setAskRate(false)}>
            Cancel
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-sm text-accent-2-800">
          {error}
        </p>
      )}
    </div>
  );
}
