import type { Metadata } from "next";
import { PayoutForm } from "@/components/setup/forms";
import { requireOnboarded } from "@/server/policies/session";
import { feeConfig } from "@/server/policies/independent";
import { setupView, syncPayoutAccount } from "@/server/services/independent-setup";

export const metadata: Metadata = { title: "Payout method" };

type Props = { searchParams: Promise<{ done?: string; refresh?: string }> };

/** Screen 2e: where the money goes and how often. Bank details stay with Stripe. */
export default async function PayoutPage({ searchParams }: Props) {
  const user = await requireOnboarded(["tutor"]);
  const { done, refresh } = await searchParams;
  // Back from Stripe's onboarding: read the account now rather than waiting for the webhook.
  if (done || refresh) await syncPayoutAccount(user.id).catch(() => null);
  const v = await setupView(user.id);
  return (
    <div className="flex max-w-[560px] flex-col gap-4 pt-8 pb-12">
      <span className="kicker">Independent setup</span>
      <h1 className="m-0">How do you want to get paid?</h1>
      {done && !v.payout.enabled && (
        <p role="status" className="m-0 border border-divider bg-accent-100 px-3 py-2 text-sm">
          Stripe still needs a few details before payouts can start. Continue with Stripe to finish.
        </p>
      )}
      {refresh && <p className="muted m-0 text-sm">That Stripe link expired. Continue to get a fresh one.</p>}
      <PayoutForm
        minor={v.minor}
        parentEmail={v.consent?.parentEmail ?? null}
        instantFeePct={feeConfig().instantPayoutFeePct}
        current={{ ...v.payout, schedule: v.payout.schedule }}
      />
    </div>
  );
}
