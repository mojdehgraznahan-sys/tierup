import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicHeader } from "@/components/app/public-header";
import { ButtonLink, Card, Tag } from "@/components/ui/primitives";
import { independentPathEnabled } from "@/server/policies/rules";
import { dollars, feeConfig, priceFor } from "@/server/policies/independent";

export const metadata: Metadata = { title: "Pricing" };

const EXAMPLE_RATE = 2500;

export default function PricingPage() {
  if (!independentPathEnabled()) notFound();
  const fees = feeConfig();
  const hour = priceFor(EXAMPLE_RATE, 60, fees);
  const half = priceFor(EXAMPLE_RATE, 30, fees);

  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <PublicHeader right={<ButtonLink href="/login">Log in</ButtonLink>} />
      <section className="flex max-w-[640px] flex-col gap-3.5 pt-12 pb-10">
        <span className="kicker text-sm">Pricing</span>
        <h1 className="text-[44px] leading-none sm:text-[56px]">Free through school. Fair when you go independent.</h1>
      </section>

      <section className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-6">
        <Card blueprint kicker="School path" className="gap-3 p-6">
          <div className="card-title text-[28px]">Free</div>
          <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-sm">
            <li>Teacher-approved tutors from your school</li>
            <li>In person in approved spaces, or online</li>
            <li>Tutors earn service hours that staff sign off on</li>
          </ul>
          <ButtonLink href="/onboarding?path=school" variant="primary" blueprint className="mt-auto self-start">
            Find my school →
          </ButtonLink>
        </Card>

        <Card kicker="Independent path" className="gap-3 border-accent-2-300 p-6">
          <div className="flex items-center gap-2">
            <div className="card-title text-[28px]">The tutor&apos;s rate</div>
            <Tag tone="accent-2">Independent</Tag>
          </div>
          <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-sm">
            <li>
              Tutors set an hourly rate from {dollars(fees.minRateCents)} to {dollars(fees.maxRateCents)}. A 30-minute session is half the hourly
              rate.
            </li>
            <li>Learners pay a {dollars(fees.serviceFeeCents)} service fee per session.</li>
            <li>Tutors keep {100 - fees.platformFeePct}% of their rate. TierUp keeps {fees.platformFeePct}%.</li>
            <li>Online only, on a private one-time Google Meet.</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <ButtonLink href="/onboarding?role=learner&path=independent" variant="primary">
              Find a tutor
            </ButtonLink>
            <ButtonLink href="/onboarding?role=tutor&path=independent">Tutor for pay</ButtonLink>
          </div>
        </Card>
      </section>

      <section className="mt-12 grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-6 border-t border-divider pt-12">
        <div className="flex flex-col gap-2">
          <span className="kicker">Example: a tutor charging {dollars(EXAMPLE_RATE)}/hr</span>
          <table className="w-full max-w-[420px] text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-1 font-semibold" scope="col"></th>
                <th className="py-1 text-right font-semibold" scope="col">30 min</th>
                <th className="py-1 text-right font-semibold" scope="col">60 min</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-divider">
                <th className="py-1.5 text-left font-normal" scope="row">Session</th>
                <td className="text-right">{dollars(half.priceCents)}</td>
                <td className="text-right">{dollars(hour.priceCents)}</td>
              </tr>
              <tr className="border-t border-divider">
                <th className="py-1.5 text-left font-normal" scope="row">Service fee</th>
                <td className="text-right">{dollars(half.serviceFeeCents)}</td>
                <td className="text-right">{dollars(hour.serviceFeeCents)}</td>
              </tr>
              <tr className="border-t border-divider font-semibold">
                <th className="py-1.5 text-left" scope="row">Learner pays</th>
                <td className="text-right">{dollars(half.totalCents)}</td>
                <td className="text-right">{dollars(hour.totalCents)}</td>
              </tr>
              <tr className="border-t border-divider">
                <th className="py-1.5 text-left font-normal" scope="row">Tutor receives</th>
                <td className="text-right">{dollars(half.tutorCents)}</td>
                <td className="text-right">{dollars(hour.tutorCents)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="kicker">Payments and refunds</span>
          <p className="m-0">Payment is held until the session happens. The tutor is paid once the learner confirms it, or automatically after 48 hours.</p>
          <p className="m-0">Cancel for free up to 24 hours before the start. If a first session with a new tutor isn&apos;t a fit, you can get a refund in the first 15 minutes.</p>
          <p className="m-0">
            Tutors get paid to a bank account for free, or instantly to a debit card for a {fees.instantPayoutFeePct}% fee. Learners and tutors under 18 need a
            parent&apos;s OK.
          </p>
        </div>
      </section>
    </main>
  );
}
