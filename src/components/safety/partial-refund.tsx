"use client";

import { useState, useTransition } from "react";
import { refundPartialAction } from "@/app/(app)/safety/actions";
import { Button } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";

/** Refund part of the session price; the tutor's share shrinks in proportion. */
export function PartialRefund({ sessionId, priceCents }: { sessionId: string; priceCents: number }) {
  const flash = useToast();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [dollars, setDollars] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Refund part…
      </Button>
    );
  }
  const cents = Math.round(Number(dollars) * 100);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <label htmlFor={`partial-${sessionId}`} className="text-[13px]">
        Refund $
      </label>
      <input
        id={`partial-${sessionId}`}
        className="input w-[90px]"
        inputMode="decimal"
        value={dollars}
        onChange={(e) => setDollars(e.target.value.replace(/[^\d.]/g, ""))}
        placeholder={(priceCents / 200).toFixed(2)}
      />
      <span className="muted text-xs">of ${(priceCents / 100).toFixed(2)}</span>
      <Button
        variant="primary"
        disabled={pending || !(cents > 0 && cents < priceCents)}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const r = await refundPartialAction(sessionId, cents);
            if (!r.ok) return setError(r.error);
            flash(r.toast);
          })
        }
      >
        Refund
      </Button>
      <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
        Cancel
      </Button>
      {error && (
        <span role="alert" className="text-xs text-accent-2-800">
          {error}
        </span>
      )}
    </span>
  );
}
