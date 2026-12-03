import { dollars, feeConfig, priceFor, type FeeConfig, type SessionLength } from "@/server/policies/independent";

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The Pricing page's worked example, from the same maths checkout uses (priceFor). */
export function breakdownLines(rateCents: number, minutes: SessionLength, fees: FeeConfig = feeConfig()) {
  const p = priceFor(rateCents, minutes, fees);
  return {
    heading: `Example: ${minutes} minutes at ${dollars(rateCents)}/hr, through TierUp`,
    price: money(p.priceCents),
    serviceFee: money(p.serviceFeeCents),
    total: money(p.totalCents),
    note: `The tutor receives ${money(p.tutorCents)} after TierUp's ${fees.platformFeePct}% fee, paid out through Stripe.`,
    /** The same session paid directly between families, plus TierUp's booking fee. */
    direct: {
      heading: `Or pay the tutor's family directly`,
      /** When it's the only example (no Stripe). */
      headingAlone: `Example: ${minutes} minutes at ${dollars(rateCents)}/hr, paid directly`,
      price: money(p.priceCents),
      bookingFee: money(fees.bookingFeeCents),
      feeCents: fees.bookingFeeCents,
    },
  };
}

/** "Or pay the tutor's family directly": the same example, paid between families, plus TierUp's booking fee. */
export function DirectBreakdown({ rateCents, minutes, fees, alone = false }: { rateCents: number; minutes: SessionLength; fees?: FeeConfig; alone?: boolean }) {
  const b = breakdownLines(rateCents, minutes, fees);
  return (
    <div className="bk">
      <div className="bk-h">{alone ? b.direct.headingAlone : b.direct.heading}</div>
      <div className="prow">
        <span>To the tutor&apos;s family (Venmo, Zelle or cash)</span>
        <span>{b.direct.price}</span>
      </div>
      {b.direct.feeCents > 0 && (
        <div className="prow">
          <span>TierUp booking fee (card, at booking)</span>
          <span>{b.direct.bookingFee}</span>
        </div>
      )}
      <p className="small">Payment instructions go to your parent after you book. TierUp doesn&apos;t handle or refund direct payments.</p>
    </div>
  );
}

export function PriceBreakdown({ rateCents, minutes, fees }: { rateCents: number; minutes: SessionLength; fees?: FeeConfig }) {
  const b = breakdownLines(rateCents, minutes, fees);
  return (
    <div className="bk">
      <div className="bk-h">{b.heading}</div>
      <div className="prow">
        <span>Price</span>
        <span>{b.price}</span>
      </div>
      <div className="prow">
        <span>Service fee</span>
        <span>{b.serviceFee}</span>
      </div>
      <div className="prow tot">
        <span>Total</span>
        <span>{b.total}</span>
      </div>
      <p className="small">{b.note}</p>
    </div>
  );
}
