import { Card, Tag } from "@/components/ui/primitives";

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export type CheckoutSummaryData = {
  tutorName: string;
  subjectName: string;
  when: string;
  durationMin: number;
  rateCents: number;
  priceCents: number;
  serviceFeeCents: number;
  totalCents: number;
  /** "Google Meet" or the library's name. */
  where: string;
  online: boolean;
};

/** Screen 2h: the slot and the price breakdown. */
export function CheckoutSummary({ v, change }: { v: CheckoutSummaryData; change?: React.ReactNode }) {
  return (
    <Card className="gap-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <b className="h text-lg">{v.when}</b>
          <span className="muted text-sm">
            {v.subjectName} with {v.tutorName} · {v.where}
          </span>
        </div>
        {change}
      </div>
      <dl className="m-0 flex flex-col gap-1.5 border-t border-divider pt-3 text-sm">
        <div className="flex justify-between">
          <dt>
            {v.durationMin} min × ${v.rateCents / 100}/hr
          </dt>
          <dd className="m-0">{money(v.priceCents)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>Service fee</dt>
          <dd className="m-0">{money(v.serviceFeeCents)}</dd>
        </div>
        <div className="flex justify-between border-t border-divider pt-1.5 font-semibold">
          <dt>Total</dt>
          <dd className="m-0">{money(v.totalCents)}</dd>
        </div>
      </dl>
      <Tag tone="accent-2" className="self-start">
        {v.online ? "Online · Google Meet" : "In person · public library"}
      </Tag>
    </Card>
  );
}

/** The small print under checkout: a Meet is created only for online sessions (rule 5). */
export function checkoutNotes(online: boolean) {
  return [
    "Free cancellation up to 24h before. Payment is held until the session ends.",
    online
      ? "After payment a private Google Meet link is created and sent to both of you. The tutor is paid out after the session is confirmed."
      : "After payment you both get the library and directions by email. Check in on the app when you arrive. The tutor is paid out after the session is confirmed.",
  ];
}

export const totalLabel = (cents: number) => money(cents);
