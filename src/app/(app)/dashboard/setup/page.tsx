import type { Metadata } from "next";
import Link from "next/link";
import { ConsentBanner } from "@/components/app/consent-banner";
import { MeetForm } from "@/components/setup/forms";
import { Card, Tag } from "@/components/ui/primitives";
import { requireOnboarded } from "@/server/policies/session";
import { setupView } from "@/server/services/independent-setup";

export const metadata: Metadata = { title: "Independent setup" };

// Decided 2026-12-02: no Stripe Identity. TierUp's Trust & Safety team approves each independent tutor by hand.
const REVIEW_TEXT = {
  pending: "TierUp's safety team looks at every new tutor's profile before learners can find them. We'll email you when you're approved.",
  verified: "You're approved by TierUp.",
  failed: "Not approved yet. Check your email from TierUp, update your profile, and the safety team will look at it again.",
} as const;

/** Independent tutor setup overview: what's left before learners can find you. */
export default async function SetupPage() {
  const user = await requireOnboarded(["tutor"]);
  const v = await setupView(user.id);
  const done = Object.fromEntries(v.steps.map((s) => [s.key, s.done]));
  const left = v.steps.filter((s) => !s.done).length;
  // The rate card shows when paid is on, the instructions card when paid directly, the Stripe card when paid through
  // TierUp. None of them affects listing: that's TierUp's approval (and consent under 18).
  const paid = v.offerings.paidOn;
  const direct = paid && v.offerings.payDirectOn;
  const stripe = paid && v.offerings.payStripeOn && v.stripeConnect;
  const stripePending = stripe && v.stripeStatus !== "ready";
  let n = 0;

  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <div className="pt-8">
        <span className="kicker">Independent setup</span>
        <h1 className="mt-1">{left ? "Finish setting up" : "You're set up"}</h1>
        <ol className="m-0 mt-3 flex list-none flex-wrap gap-2 p-0" aria-label="Setup steps">
          {["Profile", "Subjects"].map((s) => (
            <li key={s} className="tag tag-accent px-3 py-[5px] text-xs">
              ✓ {s}
            </li>
          ))}
          {v.steps.map((s) => (
            <li key={s.key} className={`tag px-3 py-[5px] text-xs ${s.done ? "tag-accent" : "tag-neutral"}`}>
              {s.done ? "✓" : "○"} {s.label}
            </li>
          ))}
        </ol>
      </div>

      {v.minor && v.consent && v.consent.status !== "approved" && <ConsentBanner status={v.consent.status} parentEmail={v.consent.parentEmail} blocked="tutor" />}

      {stripePending && (
        <p className="m-0 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
          Finish Stripe setup below to be paid through TierUp. Until then, learners can still book you as a volunteer or pay you directly.
        </p>
      )}

      {paid && (
      <Card kicker={`${++n} · Hourly rate`} className="flex-row flex-wrap items-center justify-between gap-3">
        <span className="text-sm">{done.rate ? "Set. You can change it any time." : "Set what you charge per hour, and per subject if you like."}</span>
        <Link href="/dashboard/setup/rate" className={`btn ${done.rate ? "" : "btn-primary"}`}>
          {done.rate ? "Edit rates" : "Set my rate"}
        </Link>
      </Card>
      )}

      {direct && (
        <Card kicker={`${++n} · Payment instructions (paid directly)`} className="flex-row flex-wrap items-center justify-between gap-3">
          <span className="text-sm">
            {v.hasInstructions
              ? "On file. Shared only with a learner's parent after a paid booking."
              : v.minor
                ? "Your parent adds these from their consent email. Until then, learners can't choose Directly."
                : "Add how families can pay you. Until then, learners can't choose Directly."}
          </span>
          {!v.minor && (
            <Link href="/dashboard" className={`btn ${v.hasInstructions ? "" : "btn-primary"}`}>
              {v.hasInstructions ? "Edit on dashboard" : "Add on dashboard"}
            </Link>
          )}
        </Card>
      )}

      {stripe && (
      <Card kicker={`${++n} · Through TierUp, with Stripe (optional)`} className="flex-row flex-wrap items-center justify-between gap-3">
        <span className="text-sm">
          {v.payout.enabled && v.payout.ref
            ? `${v.payout.provider === "debit_instant" ? "Debit card" : "Bank"} ${v.payout.last4 ? `••${v.payout.last4}` : ""}${v.payout.holder === "parent" ? " · held by your parent or guardian" : ""}`
            : v.payout.ref
              ? "Stripe still needs a few details."
              : v.minor
                ? "A parent or guardian sets up the account your pay goes to."
                : "Add a bank account or debit card with Stripe."}
        </span>
        <Link href="/dashboard/setup/payout" className={`btn ${done.payout ? "" : "btn-primary"}`}>
          {v.payout.enabled && v.payout.ref ? "Payout settings" : v.payout.ref ? "Finish in Stripe" : "Start Stripe setup"}
        </Link>
      </Card>
      )}

      <Card kicker={`${++n} · Approved by TierUp`} className="flex-row flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm">
          {v.idStatus === "verified" && <Tag tone="accent-2">Approved</Tag>}
          {REVIEW_TEXT[v.idStatus]}
        </span>
        {v.idStatus === "failed" && (
          <Link href="/dashboard/profile" className="btn btn-primary">
            Edit my profile
          </Link>
        )}
      </Card>

      <Card kicker="Google Meet (optional)" className="gap-3">
        <MeetForm email={v.meet.email} addToCalendar={v.meet.addToCalendar} lobbyEnabled={v.meet.lobbyEnabled} />
      </Card>

      <p className="muted m-0 text-[13px]">
        {left ? "Learners can find and book you once the steps above are done." : "Learners can find and book you."}{" "}
        <Link href="/dashboard">Back to your dashboard</Link>
      </p>
    </div>
  );
}
