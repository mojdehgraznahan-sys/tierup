import Link from "next/link";
import { ProfileLinks } from "@/components/dashboard/profile-links";
import { ProfileStrength } from "@/components/dashboard/profile-strength";
import { TutorReviews } from "@/components/dashboard/tutor-reviews";
import { displayName } from "@/lib/names";
import { RequestInbox } from "@/components/dashboard/request-inbox";
import { tutorInbox } from "@/server/services/requests";
import { timeAgo } from "@/lib/format";
import { ConsentBanner } from "@/components/app/consent-banner";
import { Card, Tag } from "@/components/ui/primitives";
import { db } from "@/server/db";
import { dollars, feeConfig, independentSetup, isMinor, rateFor, stripeStatus } from "@/server/policies/independent";
import { stripeConnectEnabled } from "@/server/policies/rules";
import { hasPayInstructions, readPayInstructions } from "@/server/services/pay-instructions";
import { OfferingsBar } from "@/components/dashboard/offerings-bar";
import { InstructionsForm } from "@/components/dashboard/instructions-form";
import { earningsView } from "@/server/services/earnings";
import { volunteerLogView } from "@/server/services/volunteer-log";
import { SessionAction } from "@/components/sessions/session-action";
import { firstName } from "@/lib/names";

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const PAYOUT_TAG = {
  paid: { label: "Paid", tone: "accent" },
  scheduled: { label: "Scheduled", tone: "neutral" },
  failed: { label: "Failed", tone: "outline" },
} as const;

/**
 * Screen 2j and wireframe 2p: the "You offer" bar and "Get paid" row; the volunteer-hours card when volunteering is
 * on; the paid card when paid is on (Stripe earnings, or the "setting up" explainer, and "Paid directly").
 * Today's sessions have Join Meet (online) or Check in (library). Until setup is done, the checklist comes first.
 */
export async function IndependentDashboard({ userId }: { userId: string }) {
  const [user, earnings, inbox, volunteerLog] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        consent: true,
        tutorStatus: true,
        independentTutor: true,
        independentSubjects: { include: { subject: true }, orderBy: { subject: { name: "asc" } } },
        tutorProfiles: { where: { path: "independent" } },
      },
    }),
    earningsView(userId),
    tutorInbox(userId, "independent"),
    volunteerLogView(userId),
  ]);
  const renderedAt = Date.now();
  const minor = isMinor(user.birthDate);
  const p = user.independentTutor!;
  const instructionsOnFile = await hasPayInstructions(userId);
  // 18+ tutors edit their own payment instructions here; under 18, the parent does it from their consent email.
  const ownInstructions = !minor && p.paidOn && p.payDirectOn ? await readPayInstructions({ kind: "tutor", userId }, userId) : null;
  const stripe = stripeStatus(p);
  const stripeConnect = stripeConnectEnabled();
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const directThisMonth = p.paidOn
    ? await db.tutoringSession.count({
        where: { tutorId: userId, path: "independent", payMethod: "direct", status: { in: ["confirmed", "completed"] }, startsAt: { gte: monthStart } },
      })
    : 0;
  const steps = independentSetup({
    profile: user.independentTutor,
    hasInstructions: instructionsOnFile,
    minor,
    consentApproved: user.consent?.status === "approved",
    profileListed: user.tutorProfiles.some((t) => t.path === "independent" && t.completeness === 100 && !t.hiddenAt),
  });
  const left = steps.filter((s) => !s.done);
  const base = p.baseRateCents;
  const kicker = p.volunteerOn && p.paidOn ? "Volunteer + paid" : p.paidOn ? "Paid" : "Volunteer";
  // Volunteer-hours card: while volunteering, or when there's a log to show.
  const showVolunteer = p.volunteerOn || volunteerLog.sessions.length > 0;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end justify-between gap-4 pt-8 pb-5">
        <div>
          <span className="kicker">Tutor dashboard · Independent · {kicker}</span>
          <h1 className="mt-1">Hey {firstName(user.name)}</h1>
        </div>
        <ProfileLinks tutorId={user.id} path="independent" />
      </div>
      <div className="-mt-2 mb-6 flex flex-col gap-3">
        <OfferingsBar
          offerings={{ volunteerOn: p.volunteerOn, paidOn: p.paidOn, payDirectOn: p.payDirectOn, payStripeOn: p.payStripeOn, rateCents: base }}
          stripeStatus={stripe}
          stripeConnect={stripeConnect}
          minRateCents={feeConfig().minRateCents}
        />
      </div>

      {minor && user.consent && user.consent.status !== "approved" && (
        <div className="mb-6">
          <ConsentBanner status={user.consent.status} parentEmail={user.consent.parentEmail} blocked="tutor" />
        </div>
      )}
      {user.tutorStatus?.pausedIndependent && (
        <p role="status" className="mt-0 mb-6 border border-accent-2-300 bg-accent-2-100 px-4 py-3 text-sm text-accent-2-800">
          Your tutoring is paused. You&apos;re hidden from learners until it&apos;s lifted.
        </p>
      )}

      {left.length > 0 && (
        <Card kicker="Finish setting up" className="mb-6 gap-2.5 p-5">
          <ul className="m-0 flex list-none flex-col p-0">
            {steps.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-2 border-t border-divider py-2.5 first:border-t-0">
                <span className="text-sm">{s.label}</span>
                <Tag tone={s.done ? "accent" : "neutral"}>{s.done ? "✓ Done" : "To do"}</Tag>
              </li>
            ))}
          </ul>
          <span className="muted flex flex-wrap items-center justify-between gap-2 text-xs">
            Learners can find you once these are done.
            <Link href="/dashboard/setup" className="btn btn-primary">
              Finish setup
            </Link>
          </span>
        </Card>
      )}

      <ProfileStrength tutorId={user.id} path="independent" />
      <TutorReviews tutorId={user.id} path="independent" tutorName={displayName(user.name)} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-6">
        {showVolunteer && (
          <Card blueprint kicker={`Volunteer hours · ${volunteerLog.yearLabel}`} className="gap-2.5 p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="flex items-baseline gap-2">
                <span className="h text-[56px] leading-none">{volunteerLog.hoursText}</span>
                <span className="text-sm">confirmed hours</span>
              </span>
              <a href="/api/volunteer-log" download className="text-[13px]">
                Download log (PDF)
              </a>
            </div>
            {volunteerLog.sessions.length === 0 ? (
              <span className="muted text-[13px]">Completed sessions show up here. Each one counts once the learner confirms it happened.</span>
            ) : (
              <ul className="m-0 flex list-none flex-col p-0">
                {volunteerLog.sessions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 border-t border-divider py-2 text-sm first:border-t-0">
                    <Link href={`/sessions/${s.threadId}`} className="text-ink no-underline hover:text-accent-700">
                      {s.label}
                    </Link>
                    <Tag tone={s.status === "confirmed" ? "accent" : s.status === "review" ? "outline" : "neutral"}>{s.statusText}</Tag>
                  </li>
                ))}
              </ul>
            )}
            <span className="muted border-t border-divider pt-2.5 text-xs">
              Kept by TierUp. Not teacher-signed: school service hours come from the school path.
            </span>
          </Card>
        )}
        {p.paidOn && (
        <Card blueprint kicker={`Paid sessions · ${earnings.monthLabel}`} className="gap-3 p-5">
          <span className="text-sm font-semibold">{base ? `${dollars(base)}/hr` : "Set a rate"}</span>
          {p.payStripeOn && stripeConnect && stripe === "ready" && (
          <div className="flex flex-col gap-2.5">
          <span className="kicker">Through TierUp (Stripe)</span>
          <div className="flex items-baseline gap-2">
            <span className="h text-[56px] leading-none">{money(earnings.earnedCents)}</span>
          </div>
          <span className="text-sm">
            {earnings.sessionCount} session{earnings.sessionCount === 1 ? "" : "s"}
          </span>
          {earnings.waitingCents > 0 && <span className="muted text-[13px]">{money(earnings.waitingCents)} waiting for learner confirm</span>}
          {earnings.nextPayout && (
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-divider pt-2.5 text-sm">
              <span>
                Next payout <b>{earnings.nextPayout.label}</b> · {money(earnings.nextPayout.amountCents)}
              </span>
              <span className="muted text-[13px]">{earnings.nextPayout.destination ?? <Link href="/dashboard/setup/payout">Set up payouts</Link>}</span>
            </div>
          )}
          </div>
          )}
          {p.payStripeOn && stripeConnect && stripe !== "ready" && (
            <div className="flex flex-col gap-1.5 border border-dashed border-divider p-3 text-[13px]">
              <b>Through TierUp (Stripe) · {stripe === "pending" ? "⏳ Setting up" : "Not set up"}</b>
              <span className="muted">
                Optional. Card payments held until the session, refunds, and payouts to a bank account. Under 18, your parent or guardian owns the
                Stripe account. Until it&apos;s approved, learners can still book you as a volunteer or pay you directly.
              </span>
              <Link href="/dashboard/setup/payout">{stripe === "none" ? "Start Stripe setup" : "Finish Stripe setup"}</Link>
            </div>
          )}
          {p.payDirectOn && (
            <div className="flex flex-col gap-1.5 border-t border-divider pt-2.5 text-[13px]">
              <b>Paid directly</b>
              <span>
                {directThisMonth} direct session{directThisMonth === 1 ? "" : "s"} this month
              </span>
              <span className="muted">
                {feeConfig().bookingFeeCents ? `Learners pay TierUp a ${dollars(feeConfig().bookingFeeCents)} booking fee. ` : ""}
                {minor ? "Your parent's" : "Your"} payment instructions are
                shared only with a learner&apos;s parent after booking.
              </span>
              {!instructionsOnFile && (
                <span className="text-accent-2-800">
                  {minor
                    ? "Waiting for your parent to add payment instructions (from their consent email). Until then, learners can't choose Directly."
                    : "Add your payment instructions below. Until then, learners can't choose Directly."}
                </span>
              )}
              {minor ? (
                <span className="muted">Your parent edits the instructions from their consent email.</span>
              ) : (
                <InstructionsForm current={ownInstructions?.text ?? ""} />
              )}
            </div>
          )}
        </Card>
        )}

        <Card kicker="Today" className="gap-0 p-5">
          {earnings.today.length === 0 && <span className="muted pt-1 text-[13px]">No sessions today.</span>}
          {earnings.today.map((s) => (
            <div key={s.id} className="flex flex-col gap-1.5 border-t border-divider py-2.5 first:border-t-0">
              <div className="flex justify-between gap-2 text-sm">
                <Link href={`/sessions/${s.threadId}`} className="font-semibold text-ink no-underline hover:text-accent-700">
                  {s.time} {s.learner} · {s.subject}
                </Link>
                <span>{s.volunteer ? "Free" : s.direct ? `Direct ${money(s.priceCents).replace(".00", "")}` : money(s.priceCents).replace(".00", "")}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="muted truncate text-xs">
                  {s.format === "online" ? (
                    <code className="font-mono">{s.meetUrl ? s.meetUrl.replace(/^https?:\/\//, "") : "Google Meet (setting up)"}</code>
                  ) : (
                    <>📍 {s.location ?? "Library"}</>
                  )}
                </span>
                <SessionAction
                  sessionId={s.id}
                  meetUrl={s.meetUrl}
                  startsAt={s.startsAt.toISOString()}
                  durationMin={s.durationMin}
                  checkIn={s.checkIn}
                  renderedAt={renderedAt}
                />
              </div>
            </div>
          ))}
        </Card>
      </div>

      {((p.paidOn && p.payStripeOn && stripeConnect) || earnings.payouts.length > 0) && (
        <>
      <div className="mt-9 mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3>Payouts</h3>
        <span className="flex gap-4 text-[13px]">
          <a href="/api/earnings/export" download>
            Export earnings (CSV)
          </a>
          <Link href="/dashboard/setup/payout">Payout settings</Link>
        </span>
      </div>
      {earnings.payouts.length === 0 ? (
        <p className="muted m-0 border-t border-divider py-3.5 text-sm">No payouts yet. Released earnings are paid out on your payout day.</p>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Recent payouts</caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Sessions</th>
              <th scope="col">Amount</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {earnings.payouts.map((p) => (
              <tr key={p.id} className="border-t border-divider">
                <td className="py-2.5">{p.date}</td>
                <td className="muted">
                  {p.sessions} session{p.sessions === 1 ? "" : "s"}
                </td>
                <td className="text-right font-semibold">{money(p.amountCents)}</td>
                <td className="w-[110px] text-right">
                  <Tag tone={PAYOUT_TAG[p.status].tone} title={p.failure ?? undefined}>
                    {PAYOUT_TAG[p.status].label}
                  </Tag>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
        </>
      )}

      <div className="mt-9 mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3>Open requests in your subjects</h3>
        <span className="muted text-[13px]">{inbox.requests.length} open</span>
      </div>
      {inbox.eligible ? (
        <RequestInbox
          items={inbox.requests.map((r) => ({
            id: r.id,
            subjectName: r.subjectName,
            description: r.description,
            learnerLabel: r.learnerLabel,
            formatText: r.formatText,
            postedText: timeAgo(r.createdAt),
            expiresText: expiresIn(r.expiresAt),
            ...("typeText" in r ? { typeText: r.typeText as string, blocked: (r as unknown as { blocked: string | null }).blocked } : {}),
          }))}
        />
      ) : (
        <p className="muted m-0 border-t border-divider py-3.5 text-sm">
          Requests show up here once you&apos;re listed: profile done and approved by TierUp.
        </p>
      )}

      <Card kicker={p.paidOn ? "Subjects & rates" : "Subjects"} className="mt-9 gap-0">
        {user.independentSubjects.map((s) => {
          const rate = rateFor(base, s.rateCents);
          return (
            <div key={s.subjectId} className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-2.5 first-of-type:border-t-0">
              <b className="h text-lg">{s.subject.name}</b>
              <Tag tone="accent-2">
                {!p.paidOn ? "Free" : `${p.volunteerOn ? "Free or " : ""}${rate ? `${dollars(rate)}/hr${s.rateCents ? "" : " · base"}` : "rate not set"}`}
              </Tag>
            </div>
          );
        })}
        <p className="muted m-0 pt-3 text-[13px]">No teacher approval on the independent path.</p>
      </Card>
    </div>
  );
}

function expiresIn(date: Date) {
  const hours = Math.max(0, Math.round((date.getTime() - Date.now()) / 3600000));
  return hours < 1 ? "expires soon" : `expires in ${hours}h`;
}
