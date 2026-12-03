import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PathCard, SITE_HREF, SiteShell } from "@/components/site/site";
import { DirectBreakdown, PriceBreakdown } from "@/components/site/price-breakdown";
import { independentPathEnabled, stripeConnectEnabled } from "@/server/policies/rules";
import { dollars, feeConfig } from "@/server/policies/independent";
import "../site.css";

// Pricing (public-site handoff, pricing.html). Every amount comes from the fee config; nothing is typed in.
// Only exists while the paid path is on (decision P5): off, the page 404s and its links are hidden.

export const metadata: Metadata = {
  title: "Pricing",
  description: "School path: free. Independent path: free with volunteer tutors, or the tutor’s own rate, paid directly between families.",
};

/** The example on the pink card: 60 minutes at $20/hr. */
const EXAMPLE = { rateCents: 2000, minutes: 60 as const };

export default function PricingPage() {
  if (!independentPathEnabled()) notFound();
  const fees = feeConfig();
  // Decided 2026-12-02: no Stripe for now. Paid tutors are paid family to family, outside TierUp.
  const stripe = stripeConnectEnabled();

  return (
    <SiteShell independent>
      <section className="hero">
        <div>
          <h1>Pricing</h1>
          <p className="sub">Two paths. Pick the one that fits.</p>
        </div>
      </section>
      <section className="sec paths" aria-labelledby="pp">
        <h2 className="sr-only" id="pp">
          Prices by path
        </h2>
        <div className="pgrid">
          <PathCard
            path="school"
            tag="School path"
            title="Free"
            body="Meet a tutor from your school in the library, at lunch or after school."
            primary={{ href: SITE_HREF.getHelp, label: "Get help" }}
            secondary={{ href: SITE_HREF.tutorForHours, label: "Tutor for service hours" }}
          >
            <ul className="rules">
              <li>
                <span>Free for learners</span>
              </li>
              <li>
                <span>Every tutor is approved by a teacher</span>
              </li>
              <li>
                <span>Tutors earn service hours, signed off by a teacher</span>
              </li>
            </ul>
          </PathCard>
          {stripe ? (
            <PathCard
              path="independent"
              tag="Independent path"
              title="Free, or the tutor's rate"
              body={`Volunteer tutors are free. Paid tutors set their own rate, from ${dollars(fees.minRateCents)}/hr, and you pay when you book.`}
              primary={{ href: SITE_HREF.findTutor, label: "Find a tutor" }}
              secondary={{ href: SITE_HREF.tutorForPay, label: "Become a tutor" }}
            >
              <PriceBreakdown rateCents={EXAMPLE.rateCents} minutes={EXAMPLE.minutes} fees={fees} />
              <DirectBreakdown rateCents={EXAMPLE.rateCents} minutes={EXAMPLE.minutes} fees={fees} />
              <ul className="rules">
                <li>
                  <span>Through TierUp, Stripe holds your payment until the session happens</span>
                </li>
                <li>
                  <span>
                    Free cancellation up to 24 hours before
                    {fees.bookingFeeCents ? `, and the ${dollars(fees.bookingFeeCents)} booking fee is refunded on direct bookings` : ""}
                  </span>
                </li>
                <li>
                  <span>Through TierUp, a refund in the first 15 minutes if a first session with a new tutor isn&apos;t a fit</span>
                </li>
                <li>
                  <span>Under 18? A parent approves each paid booking</span>
                </li>
                <li>
                  <span>Volunteer sessions: nothing to pay, no fees</span>
                </li>
                <li>
                  <span>Sign in with your Gmail account, through Google</span>
                </li>
              </ul>
            </PathCard>
          ) : (
            <PathCard
              path="independent"
              tag="Independent path"
              title="Free, or the tutor's rate"
              body={`Volunteer tutors are free. Some tutors charge their own rate, from ${dollars(fees.minRateCents)}/hr, and families pay them directly.`}
              primary={{ href: SITE_HREF.findTutor, label: "Find a tutor" }}
              secondary={{ href: SITE_HREF.tutorForPay, label: "Become a tutor" }}
            >
              <DirectBreakdown rateCents={EXAMPLE.rateCents} minutes={EXAMPLE.minutes} fees={fees} alone />
              <ul className="rules">
                <li>
                  <span>Volunteer sessions: nothing to pay</span>
                </li>
                <li>
                  <span>Paid sessions: pay the tutor&apos;s family directly (Venmo, Zelle or cash). TierUp doesn&apos;t handle the money.</span>
                </li>
                <li>
                  <span>Under 18? A parent approves each paid booking and gets the payment instructions</span>
                </li>
                <li>
                  <span>Free cancellation up to 24 hours before</span>
                </li>
                <li>
                  <span>Sign in with your Gmail account, through Google</span>
                </li>
              </ul>
            </PathCard>
          )}
        </div>
      </section>
    </SiteShell>
  );
}
