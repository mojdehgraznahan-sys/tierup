import Link from "next/link";
import { ProfileLinks } from "@/components/dashboard/profile-links";
import { ProfileStrength } from "@/components/dashboard/profile-strength";
import { RequestInbox } from "@/components/dashboard/request-inbox";
import { tutorInbox } from "@/server/services/requests";
import { timeAgo } from "@/lib/format";
import { ConsentBanner } from "@/components/app/consent-banner";
import { Card, Tag } from "@/components/ui/primitives";
import { db } from "@/server/db";
import { dollars, feeConfig, independentSetup, isMinor, rateFor } from "@/server/policies/independent";
import { earningsView } from "@/server/services/earnings";
import { volunteerLogView } from "@/server/services/volunteer-log";
import { ModeSwitch } from "@/components/dashboard/mode-switch";
import { SessionAction } from "@/components/sessions/session-action";
import { firstName } from "@/lib/names";

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const PAYOUT_TAG = {
  paid: { label: "Paid", tone: "accent" },
  scheduled: { label: "Scheduled", tone: "neutral" },
  failed: { label: "Failed", tone: "outline" },
} as const;

/** "School · 14.5 hrs | Independent" for tutors on both paths (screen 2j). */
/**
 * Screen 2j and wireframe 2p: paid tutors see earnings, volunteers their volunteer-hours log, with the
 * "You teach as: Paid | Volunteer" switch. Today's sessions have Join Meet (online) or Check in (library).
 * Until setup is done, the checklist comes first.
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
  const steps = independentSetup({
    profile: user.independentTutor,
    minor,
    consentApproved: user.consent?.status === "approved",
    profileListed: user.tutorProfiles.some((t) => t.path === "independent" && t.completeness === 100 && !t.hiddenAt),
  });
  const left = steps.filter((s) => !s.done);
  const base = user.independentTutor?.baseRateCents ?? null;
  const volunteer = user.independentTutor?.mode === "volunteer";
  const paidPending = !!user.independentTutor?.paidRequestedAt;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end justify-between gap-4 pt-8 pb-5">
        <div>
          <span className="kicker">Tutor dashboard · Independent · {volunteer ? "Volunteer" : "Paid"}</span>
          <h1 className="mt-1">Hey {firstName(user.name)}</h1>
        </div>
        <ProfileLinks tutorId={user.id} />
      </div>
      <div className="-mt-2 mb-6 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Tag tone="accent-2">Independent</Tag>
          {volunteer ? (
            <Tag tone="neutral">Volunteer · Free</Tag>
          ) : (
            base && (
              <span className="muted">
                Rate: {dollars(base)}/hr · <Link href="/dashboard/setup/rate">Edit</Link>
              </span>
            )
          )}
        </div>
        {user.independentTutor && (
          <ModeSwitch mode={user.independentTutor.mode} paidPending={paidPending} rateCents={base} minRateCents={feeConfig().minRateCents} />
        )}
        {paidPending && (
          <p role="status" className="m-0 flex flex-wrap items-center justify-between gap-2 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
            You&apos;re still listed as a volunteer, and new bookings are free, until Stripe payouts are set up.
            <Link href="/dashboard/setup" className="btn btn-primary">
              Finish Stripe setup
            </Link>
          </p>
        )}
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
      <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-6">
        {volunteer ? (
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
              Kept by TierUp and confirmed by your learners. Not signed by a school.
            </span>
          </Card>
        ) : (
        <Card blueprint kicker={`Earnings · ${earnings.monthLabel}`} className="gap-2.5 p-5">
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
          <span className="muted text-xs">Payments and payouts run through Stripe.</span>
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
                <span>{s.volunteer ? "Free" : money(s.priceCents).replace(".00", "")}</span>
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

      {(!volunteer || earnings.payouts.length > 0) && (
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
          }))}
        />
      ) : (
        <p className="muted m-0 border-t border-divider py-3.5 text-sm">
          {volunteer
            ? "Requests show up here once you're listed: profile and ID check done."
            : "Requests show up here once you're listed: profile, rate, Stripe payouts and ID check done."}
        </p>
      )}

      <Card kicker={volunteer ? "Subjects" : "Subjects & rates"} className="mt-9 gap-0">
        {user.independentSubjects.map((s) => {
          const rate = rateFor(base, s.rateCents);
          return (
            <div key={s.subjectId} className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-2.5 first-of-type:border-t-0">
              <b className="h text-lg">{s.subject.name}</b>
              <Tag tone="accent-2">{volunteer ? "Free" : rate ? `${dollars(rate)}/hr${s.rateCents ? "" : " · base"}` : "Rate not set"}</Tag>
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
