import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PublicHeader } from "@/components/app/public-header";
import { Button, Card, Tag } from "@/components/ui/primitives";
import { decideConsent, getConsentByToken } from "@/server/services/consent";
import { startParentPayoutSetup, syncPayoutAccount } from "@/server/services/independent-setup";
import { readPayInstructions, savePayInstructions } from "@/server/services/pay-instructions";
import { UserError } from "@/server/errors";
import { isMinor } from "@/server/policies/independent";
import { parentConsentEnabled, stripeConnectEnabled } from "@/server/policies/rules";
import { displayName, gradeLabel } from "@/lib/names";

export const metadata: Metadata = { title: "Parent consent", robots: { index: false } };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ payout?: string; saved?: string; error?: string }> };

const SAFETY = [
  "Tutors are students approved by a teacher for each subject they teach.",
  "In-person sessions happen only in approved school spaces.",
  "Online sessions use a private, one-time Google Meet that only your child and their tutor can join.",
  "School staff can see every chat and session, and anyone can report a problem.",
];

/** The independent (paid) path: no school, so the safety story is different. */
const INDEPENDENT_SAFETY = [
  "TierUp's safety team approves every independent tutor before anyone can book them.",
  "Paid sessions happen online, on a private, one-time Google Meet, or in person at a public library, never at someone's home. Both people check in when they arrive.",
  "TierUp's safety team can see every chat, and anyone can report a problem.",
  "Your child signs in to the paid path with their Gmail account, through Google. TierUp only gets their name and email address.",
  "Volunteer sessions are free. Paid sessions are paid directly between families, outside TierUp, with payment instructions only a learner's parent sees.",
];

export default async function ConsentPage({ params, searchParams }: Props) {
  const { token } = await params;
  const { payout, saved, error } = await searchParams;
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

  const minorIndependentTutor = independent && tutor && isMinor(student.birthDate) ? student.independentTutor : null;
  // Under-18 tutors paid through TierUp: the parent owns the Stripe payout account (decided 2026-12-02).
  const payoutProfile = stripeConnectEnabled() && minorIndependentTutor?.paidOn && minorIndependentTutor.payStripeOn ? minorIndependentTutor : null;
  // Under-18 tutors paid directly: the parent adds the payment instructions here (decided 2026-12-02).
  const directProfile = minorIndependentTutor?.paidOn && minorIndependentTutor.payDirectOn ? minorIndependentTutor : null;
  const instructions = directProfile && consent.status !== "declined" ? await readPayInstructions({ kind: "tutor_parent", consentToken: token }, student.id) : null;

  async function saveInstructions(formData: FormData) {
    "use server";
    try {
      await savePayInstructions({ kind: "parent", consentToken: token }, String(formData.get("instructions") ?? ""));
    } catch (err) {
      const message = err instanceof UserError ? err.message : err instanceof Error && "issues" in err ? "Add how families can pay, e.g. Venmo @parent-name." : null;
      if (!message) throw err;
      redirect(`/consent/${token}?error=${encodeURIComponent(message)}`);
    }
    redirect(`/consent/${token}?saved=1`);
  }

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
              ? stripeConnectEnabled()
                ? "If they're paid through TierUp, the Stripe payout account is yours. If they're paid directly, you add the payment instructions."
                : "If they tutor for pay, families pay them directly, and you add the payment instructions here."
              : tutor
              ? "Tutors earn volunteer service hours that their teachers sign off on."
              : "You'll get an email whenever they book a session"}
            {!tutor && (consent.sendSummaries ? ", plus a short summary after each one." : ".")}
          </p>
        </Card>

        {directProfile && consent.status !== "declined" && (
          <Card kicker="Payment instructions for direct payments" className="gap-3 p-5">
            <p className="m-0 text-sm">
              {name} is paid directly between families. Tell a learner&apos;s family how to pay you, e.g. Venmo @parent-name, Zelle, or cash at the
              session. Use your own account: payments go parent to parent, never to {name}&apos;s own account.
            </p>
            <form action={saveInstructions} className="flex flex-col gap-2">
              <label htmlFor="instructions" className="field-label">
                How families can pay
              </label>
              <textarea
                id="instructions"
                name="instructions"
                className="input min-h-[72px]"
                maxLength={300}
                required
                defaultValue={instructions?.text ?? ""}
                placeholder="e.g. Venmo @parent-name, Zelle, or cash at the session"
              />
              <span className="muted text-xs">
                Shared only with a learner&apos;s parent after a paid booking. Never shown on the profile or in chat. TierUp doesn&apos;t handle or refund
                direct payments.
              </span>
              {instructions?.removed && <span className="text-sm text-accent-2-800">TierUp&apos;s safety team removed the earlier instructions. Add new ones to turn direct payment back on.</span>}
              {error && (
                <span role="alert" className="text-sm text-accent-2-800">
                  {error}
                </span>
              )}
              {saved && <span className="text-sm text-accent-800">✓ Saved</span>}
              <Button type="submit" variant="primary" className="self-start">
                {instructions?.text ? "Update instructions" : "Save instructions"}
              </Button>
            </form>
          </Card>
        )}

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
                <span className="kicker">Stripe payout account (yours)</span>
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
