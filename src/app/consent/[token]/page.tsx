import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PublicHeader } from "@/components/app/public-header";
import { Button, Card, Tag } from "@/components/ui/primitives";
import { decideConsent, getConsentByToken } from "@/server/services/consent";
import { startParentPayoutSetup, syncPayoutAccount } from "@/server/services/independent-setup";
import { isMinor } from "@/server/policies/independent";
import { parentConsentEnabled } from "@/server/policies/rules";
import { displayName, gradeLabel } from "@/lib/names";

export const metadata: Metadata = { title: "Parent consent", robots: { index: false } };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ payout?: string }> };

const SAFETY = [
  "Tutors are students approved by a teacher for each subject they teach.",
  "In-person sessions happen only in approved school spaces.",
  "Online sessions use a private, one-time Google Meet that only your child and their tutor can join.",
  "School staff can see every chat and session, and anyone can report a problem.",
];

/** The independent (paid) path: no school, so the safety story is different. */
const INDEPENDENT_SAFETY = [
  "Independent tutors pass an ID check before anyone can book them.",
  "Paid sessions happen online, on a private, one-time Google Meet, or in person at a public library, never at someone's home. Both people check in when they arrive.",
  "TierUp's safety team can see every chat, and anyone can report a problem.",
  "Your child signs in to the paid path with their Gmail account, through Google. TierUp only gets their name and email address.",
  "Payment is held until the session happens, and refunds are reviewed by TierUp.",
];

export default async function ConsentPage({ params, searchParams }: Props) {
  const { token } = await params;
  const { payout } = await searchParams;
  let consent = await getConsentByToken(token);
  if (!consent) notFound();
  // Back from Stripe: read the payout account now rather than waiting for the webhook.
  if (payout && consent.student.independentTutor?.payoutAccountRef) {
    await syncPayoutAccount(consent.studentId).catch(() => null);
    consent = (await getConsentByToken(token))!;
  }

  const { student } = consent;
  // Independent minors always need consent; the school path only while PARENT_CONSENT is on.
  const independent = student.paths.some((p) => p.path === "independent");
  const schoolPath = parentConsentEnabled() && (!independent || student.paths.some((p) => p.path === "school"));
  if (!independent && !schoolPath) notFound();
  const safety = [...(schoolPath ? SAFETY : []), ...(independent ? INDEPENDENT_SAFETY : [])];
  const name = displayName(student.name);
  const tutor = student.roles.includes("tutor");

  // Under-18 independent tutors: the parent holds the payout account (rule 11).
  const payoutProfile = independent && tutor && isMinor(student.birthDate) ? student.independentTutor : null;

  async function setUpPayout() {
    "use server";
    redirect(await startParentPayoutSetup(token));
  }

  async function decide(formData: FormData) {
    "use server";
    const decision = formData.get("decision") === "approved" ? "approved" : "declined";
    await decideConsent(token, decision);
    redirect(`/consent/${token}`);
  }

  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <PublicHeader />
      <div className="mx-auto flex max-w-[560px] flex-col gap-6 pt-8">
        <div className="flex flex-col gap-2">
          <span className="kicker">Parent or guardian consent</span>
          <h1 className="text-[34px] sm:text-[40px]">
            {name} wants to {tutor ? "tutor on" : "get help on"} TierUp
          </h1>
          <p className="muted m-0">
            {[gradeLabel(student.grade) && `${gradeLabel(student.grade)} grade`, student.school?.name ?? (student.city && student.region ? `${student.city}, ${student.region}` : null)]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>

        <Card blueprint kicker="How TierUp keeps students safe" className="gap-3 p-6">
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
            {safety.map((s) => (
              <li key={s} className="flex gap-2">
                <span className="text-accent-700">✓</span>
                {s}
              </li>
            ))}
          </ul>
          <p className="muted m-0 text-sm">
            {tutor && !schoolPath
              ? "Payouts go to an account a parent or guardian holds, and you'll confirm it."
              : tutor
              ? "Tutors earn volunteer service hours that their teachers sign off on."
              : "You'll get an email whenever they book a session"}
            {!tutor && (consent.sendSummaries ? ", plus a short summary after each one." : ".")}
          </p>
        </Card>

        {consent.status === "pending" ? (
          <form action={decide} className="flex flex-wrap gap-3">
            <Button type="submit" name="decision" value="approved" variant="primary" size="lg">
              I approve
            </Button>
            <Button type="submit" name="decision" value="declined" size="lg">
              Decline
            </Button>
          </form>
        ) : (
          <Card className="gap-3 p-5">
            <div className="flex items-center gap-3">
              <Tag tone={consent.status === "approved" ? "accent" : "outline"}>
                {consent.status === "approved" ? "✓ Approved" : "Declined"}
              </Tag>
              <span className="text-sm">
                {consent.status === "approved"
                  ? `Thanks! ${name} can now ${tutor ? (schoolPath ? "tutor once a teacher approves their subjects" : "finish setting up to tutor") : "book sessions"}.`
                  : `${name} can browse, but can't book or tutor.`}
              </span>
            </div>
            {consent.status === "approved" && payoutProfile && (
              <div className="flex flex-col gap-2 border-t border-divider pt-3">
                <span className="kicker">Payout account</span>
                {payoutProfile.payoutsEnabled ? (
                  <span className="text-sm">
                    ✓ {name}&apos;s pay goes to your {payoutProfile.payoutProvider === "debit_instant" ? "debit card" : "bank account"}
                    {payoutProfile.payoutLast4 ? ` ••${payoutProfile.payoutLast4}` : ""}.
                  </span>
                ) : (
                  <>
                    <span className="text-sm">
                      {name}&apos;s earnings go to an account you hold. Add a bank account or debit card with Stripe, our payment provider.
                      TierUp never sees the details.
                      {payout === "done" && " Stripe still needs a few details."}
                    </span>
                    <form action={setUpPayout}>
                      <Button type="submit" variant="primary">
                        {payoutProfile.payoutAccountRef ? "Continue with Stripe" : "Set up the payout account"}
                      </Button>
                    </form>
                  </>
                )}
              </div>
            )}
            <form action={decide}>
              <Button
                type="submit"
                name="decision"
                value={consent.status === "approved" ? "declined" : "approved"}
                variant="ghost"
                className="text-[13px]"
              >
                {consent.status === "approved" ? "Withdraw consent" : "Change my answer: approve"}
              </Button>
            </form>
          </Card>
        )}
      </div>
    </main>
  );
}
