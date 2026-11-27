import type { Metadata } from "next";
import { RateForm } from "@/components/setup/forms";
import { requireOnboarded } from "@/server/policies/session";
import { rateView } from "@/server/services/independent-setup";

export const metadata: Metadata = { title: "Hourly rate" };

/** Screen 2d: one base rate, optional per-subject changes, with a live "you receive" preview. */
export default async function RatePage() {
  const user = await requireOnboarded(["tutor"]);
  const v = await rateView(user.id);
  return (
    <div className="flex max-w-[560px] flex-col gap-4 pt-8 pb-12">
      <span className="kicker">Independent setup</span>
      <h1 className="m-0">Set your hourly rate</h1>
      <RateForm baseRateCents={v.baseRateCents} subjects={v.subjects} fees={v.fees} />
    </div>
  );
}
