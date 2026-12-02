import type { Metadata } from "next";
import Link from "next/link";
import { ConsentBanner } from "@/components/app/consent-banner";
import { IdCheckButton, MeetForm } from "@/components/setup/forms";
import { Card, Tag } from "@/components/ui/primitives";
import { requireOnboarded } from "@/server/policies/session";
import { setupView, syncIdCheck } from "@/server/services/independent-setup";

export const metadata: Metadata = { title: "Independent setup" };

type Props = { searchParams: Promise<{ id?: string }> };

const ID_TEXT = {
  pending: "Stripe checks a photo ID and a selfie. It takes a few minutes.",
  verified: "Your ID is verified.",
  failed: "The check didn't go through. You can try again.",
} as const;

/** Independent tutor setup overview: what's left before learners can find you. */
export default async function SetupPage({ searchParams }: Props) {
  const user = await requireOnboarded(["tutor"]);
  // Back from Stripe Identity: read the result now rather than waiting for the webhook.
  if ((await searchParams).id === "done") await syncIdCheck(user.id).catch(() => null);
  const v = await setupView(user.id);
  const done = Object.fromEntries(v.steps.map((s) => [s.key, s.done]));
  const left = v.steps.filter((s) => !s.done).length;
  // Volunteers need no rate and no Stripe, unless they've asked to switch to paid ("Finish Stripe setup").
  const paidSteps = v.mode === "paid" || v.paidPending;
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

      {v.paidPending && (
        <p className="m-0 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
          You asked to tutor for pay. Finish Stripe setup below; until then you stay listed as a volunteer, and new bookings are free.
        </p>
      )}

      {paidSteps && (
        <>
      <Card kicker={`${++n} · Hourly rate`} className="flex-row flex-wrap items-center justify-between gap-3">
        <span className="text-sm">{done.rate ? "Set. You can change it any time." : "Set what you charge per hour, and per subject if you like."}</span>
        <Link href="/dashboard/setup/rate" className={`btn ${done.rate ? "" : "btn-primary"}`}>
          {done.rate ? "Edit rates" : "Set my rate"}
        </Link>
      </Card>

      <Card kicker={`${++n} · Payouts with Stripe`} className="flex-row flex-wrap items-center justify-between gap-3">
        <span className="text-sm">
          {done.payout || (v.payout.enabled && v.payout.ref)
            ? `${v.payout.provider === "debit_instant" ? "Debit card" : "Bank"} ${v.payout.last4 ? `••${v.payout.last4}` : ""}${v.payout.holder === "parent" ? " · held by your parent or guardian" : ""}`
            : v.payout.ref
              ? "Stripe still needs a few details."
              : v.minor
                ? "A parent or guardian sets up the account your pay goes to."
                : "Add a bank account or debit card with Stripe."}
        </span>
        <Link href="/dashboard/setup/payout" className={`btn ${done.payout ? "" : "btn-primary"}`}>
          {done.payout || (v.payout.enabled && v.payout.ref) ? "Payout settings" : v.payout.ref ? "Finish in Stripe" : "Set up payouts with Stripe"}
        </Link>
      </Card>
        </>
      )}

      <Card kicker={`${++n} · ID check`} className="flex-row flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm">
          {v.idStatus === "verified" && <Tag tone="accent-2">ID-verified</Tag>}
          {ID_TEXT[v.idStatus]}
        </span>
        {v.idStatus !== "verified" && <IdCheckButton retry={v.idStatus === "failed"} />}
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
