import type { Metadata } from "next";
import { ReportedReview } from "@/components/moderation/reported-review";
import Link from "next/link";
import { ActionButton } from "@/components/staff/action-button";
import { PartialRefund } from "@/components/safety/partial-refund";
import { Card, Tag } from "@/components/ui/primitives";
import { requireOnboarded } from "@/server/policies/session";
import { idChecks, reviewQueue, safetyReports, safetySessionLog } from "@/server/services/trust-safety";
import { timeAgo } from "@/lib/format";
import {
  dismissReportAction,
  hideProfileAction,
  pauseAction,
  refundFullAction,
  rejectIdAction,
  releaseAction,
  countHoursAction,
  noHoursAction,
  confirmNoShowAction,
  closeDirectCaseAction,
  refundFeeAction,
  removeInstructionsAction,
  moderateReviewAction,
  unhideProfileAction,
  unpauseAction,
  verifyIdAction,
  warnAction,
} from "./actions";

export const metadata: Metadata = { title: "Trust & Safety" };

type Tab = "reviews" | "reports" | "ids" | "log";
const TABS: [Tab, string][] = [
  ["reviews", "Refund reviews"],
  ["reports", "Reports"],
  ["ids", "New tutors"],
  ["log", "Sessions"],
];
type Props = { searchParams: Promise<{ tab?: string }> };

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const time = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(d);

/** TierUp's Trust & Safety console: the independent (paid) path only. */
export default async function SafetyPage({ searchParams }: Props) {
  const actor = await requireOnboarded(["trust_safety"]);
  const raw = (await searchParams).tab;
  const tab: Tab = raw === "reports" || raw === "log" || raw === "ids" ? raw : "reviews";
  const [reviews, reports] = await Promise.all([reviewQueue(actor), safetyReports(actor)]);
  const openReports = reports.filter((r) => r.status === "new").length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4 pt-8">
        <div>
          <span className="kicker">Independent path</span>
          <h1 className="mt-1">Trust &amp; Safety</h1>
        </div>
        <nav className="seg" aria-label="Trust & Safety sections">
          {TABS.map(([t, label]) => (
            <Link key={t} href={`/safety?tab=${t}`} className="seg-opt" aria-current={tab === t ? "page" : undefined}>
              {label}
              {t === "reviews" && reviews.length ? ` (${reviews.length})` : ""}
              {t === "reports" && openReports ? ` (${openReports})` : ""}
            </Link>
          ))}
        </nav>
      </div>
      {tab === "reviews" && <Reviews reviews={reviews} />}
      {tab === "reports" && <Reports reports={reports} />}
      {tab === "ids" && <IdChecks actor={actor} />}
      {tab === "log" && <Log actor={actor} />}
    </div>
  );
}

function Reviews({ reviews }: { reviews: Awaited<ReturnType<typeof reviewQueue>> }) {
  if (!reviews.length) return <p className="muted m-0">No sessions waiting for a review.</p>;
  return (
    <div className="flex flex-col gap-4">
      {reviews.map((r) => (
        <Card key={r.id} className="gap-3 p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <b className="h text-lg">
                {r.subject}: {r.learner} with {r.tutor}
              </b>
              <span className="muted text-[13px]">{r.when} (Eastern)</span>
            </div>
            {r.volunteer ? (
              <Tag tone="neutral">Free · volunteer · no hours yet</Tag>
            ) : r.direct ? (
              <Tag tone="accent-2">
                Direct {money(r.direct.priceCents)}
                {r.direct.feeCents ? ` · ${money(r.direct.feeCents)} fee` : ""}
              </Tag>
            ) : (
              <Tag tone="accent-2">On hold · {money(r.totalCents)} paid</Tag>
            )}
          </div>
          <dl className="m-0 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[150px_1fr]">
            <dt className="muted">Learner said</dt>
            <dd className="m-0">
              <b>{r.learnerSaid}</b>
              {r.comment ? `: "${r.comment}"` : ""}
            </dd>
            <dt className="muted">Tutor said</dt>
            <dd className="m-0">
              {r.tutorSaid ?? "No wrap-up yet"}
              {r.tutorFeedback ? `: "${r.tutorFeedback}"` : ""}
            </dd>
            <dt className="muted">Meet log</dt>
            <dd className="m-0">
              {r.attendance.length
                ? r.attendance.map((a) => `${a.who} ${time(a.joinedAt)}–${a.leftAt ? time(a.leftAt) : "?"}`).join(" · ")
                : "No attendance recorded"}
            </dd>
            {r.volunteer || r.direct ? (
              <>
                <dt className="muted">Learner reliability</dt>
                <dd className="m-0">
                  {r.learnerReliability.lateCancels} late cancellation{r.learnerReliability.lateCancels === 1 ? "" : "s"} ·{" "}
                  {r.learnerReliability.noShows} no-show{r.learnerReliability.noShows === 1 ? "" : "s"} on free sessions (90 days)
                </dd>
              </>
            ) : (
              <>
                <dt className="muted">Tutor&apos;s share</dt>
                <dd className="m-0">{money(r.tutorCents)}</dd>
              </>
            )}
          </dl>
          {r.direct ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-divider pt-3">
              <ActionButton
                action={confirmNoShowAction.bind(null, r.id)}
                variant="primary"
                confirm={r.direct.feeRefundable ? `Confirm the no-show and refund the ${money(r.direct.feeCents)} booking fee?` : "Confirm the no-show?"}
              >
                Confirm no-show{r.direct.feeRefundable ? ` (refund ${money(r.direct.feeCents)})` : ""}
              </ActionButton>
              <ActionButton action={closeDirectCaseAction.bind(null, r.id)} confirm="Close this case?">
                Close
              </ActionButton>
              <span className="muted text-xs">TierUp can&apos;t refund the {money(r.direct.priceCents)} paid between the families.</span>
              <Link href={`/sessions/${r.threadId}`} className="ml-auto text-[13px]">
                Read the chat →
              </Link>
            </div>
          ) : r.volunteer ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-divider pt-3">
              <ActionButton action={countHoursAction.bind(null, r.id)} variant="primary" confirm={`Add this session to ${r.tutor}'s volunteer log?`}>
                Count the hours
              </ActionButton>
              <ActionButton action={noHoursAction.bind(null, r.id)} confirm="Close this case with no volunteer hours?">
                No hours
              </ActionButton>
              <Link href={`/sessions/${r.threadId}`} className="ml-auto text-[13px]">
                Read the chat →
              </Link>
            </div>
          ) : (
          <div className="flex flex-wrap items-center gap-2 border-t border-divider pt-3">
            <ActionButton action={refundFullAction.bind(null, r.id)} variant="primary" confirm={`Refund ${money(r.totalCents)} in full? The tutor gets nothing for this session.`}>
              Refund in full
            </ActionButton>
            <PartialRefund sessionId={r.id} priceCents={r.priceCents} />
            <ActionButton action={releaseAction.bind(null, r.id)} confirm={`Release ${money(r.tutorCents)} to ${r.tutor}?`}>
              Release to tutor
            </ActionButton>
            <Link href={`/sessions/${r.threadId}`} className="ml-auto text-[13px]">
              Read the chat →
            </Link>
          </div>
          )}
        </Card>
      ))}
    </div>
  );
}

const REPORT_TAG = { new: ["New", "accent-2"], dismissed: ["Dismissed", "neutral"], warned: ["Warned", "outline"], paused: ["Paused", "outline"] } as const;

function Reports({ reports }: { reports: Awaited<ReturnType<typeof safetyReports>> }) {
  if (!reports.length) return <p className="muted m-0">No reports on the independent path.</p>;
  return (
    <div className="flex flex-col gap-3">
      {reports.map((r) => (
        <Card key={r.id} className="gap-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b>
              Report #{r.number}
              {r.against ? ` · about ${r.against.name}` : ""}
            </b>
            <span className="flex items-center gap-2">
              <span className="muted text-xs">{timeAgo(r.createdAt)}</span>
              <Tag tone={REPORT_TAG[r.status][1]}>{REPORT_TAG[r.status][0]}</Tag>
            </span>
          </div>
          <span className="text-sm">
            {r.automatic ? "Automatic: " : r.reporter ? `From ${r.reporter}: ` : ""}
            {r.reason}
          </span>
          {r.message && <blockquote className="m-0 border-l-2 border-accent-2-300 pl-3 text-[13px]">&ldquo;{r.message}&rdquo;</blockquote>}
          {r.review && <ReportedReview review={r.review} act={(a) => moderateReviewAction.bind(null, r.id, a)} />}
          <div className="flex flex-wrap items-center gap-2">
            {r.status === "new" && (
              <>
                <ActionButton action={dismissReportAction.bind(null, r.id)} variant="ghost">
                  Dismiss
                </ActionButton>
                {r.against && (
                  <ActionButton action={warnAction.bind(null, r.id)} confirm={`Email ${r.against.name} a warning?`}>
                    Warn
                  </ActionButton>
                )}
              </>
            )}
            {r.against?.tutor &&
              (r.against.paused ? (
                <ActionButton action={unpauseAction.bind(null, r.id)} variant="ghost">
                  Unpause tutor
                </ActionButton>
              ) : (
                <ActionButton action={pauseAction.bind(null, r.id)} variant="primary" confirm={`Pause ${r.against.name}? Their upcoming paid sessions are cancelled and refunded.`}>
                  Pause tutor
                </ActionButton>
              ))}
            {r.against?.tutor &&
              r.against.hasProfile &&
              (r.against.profileHidden ? (
                <ActionButton action={unhideProfileAction.bind(null, r.id)} variant="ghost">
                  Unhide profile
                </ActionButton>
              ) : (
                <ActionButton
                  action={hideProfileAction.bind(null, r.id)}
                  confirm={`Hide ${r.against.name}'s profile? Learners can't find or book them until you unhide it. Booked sessions stay on.`}
                >
                  Hide profile
                </ActionButton>
              ))}
            {r.feeRefundable && (
              <ActionButton action={refundFeeAction.bind(null, r.feeRefundable)} confirm="Refund this booking's fee?">
                Refund booking fee
              </ActionButton>
            )}
            {r.against?.hasInstructions && (
              <ActionButton
                action={removeInstructionsAction.bind(null, r.id)}
                confirm={`Remove ${r.against.name}'s payment instructions? Direct payment stops for new bookings until their family adds new ones.`}
              >
                Remove payment instructions
              </ActionButton>
            )}
            {r.threadId && (
              <Link href={`/sessions/${r.threadId}`} className="ml-auto text-[13px]">
                Read the chat →
              </Link>
            )}
          </div>
          {r.actions.length > 0 && <span className="muted text-xs">Actions: {r.actions.join(", ")}</span>}
        </Card>
      ))}
    </div>
  );
}

const PAYMENT_LABEL: Record<string, string> = { held: "held", captured: "released", disputed: "on hold", refunded: "refunded", pending: "unpaid", none: "none" };

async function Log({ actor }: { actor: Awaited<ReturnType<typeof requireOnboarded>> }) {
  const sessions = await safetySessionLog(actor);
  if (!sessions.length) return <p className="muted m-0">No independent sessions yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="text-left">
            {["When (Eastern)", "Tutor → learner", "Subject", "Where", "Status", "Payment", "Meet or check-ins", ""].map((h) => (
              <th key={h} scope="col" className="py-2 pr-3 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id} className="border-t border-divider">
              <td className="py-2 pr-3">{s.when}</td>
              <td className="pr-3">
                {s.tutor} → {s.learner}
              </td>
              <td className="pr-3">{s.subject}</td>
              <td className="pr-3">{s.where}</td>
              <td className="pr-3">
                {s.status}
                {s.lateCancelByLearner && <span className="muted block text-xs">late, by the learner</span>}
              </td>
              <td className="pr-3">
                {s.volunteer
                  ? "Free · volunteer"
                  : s.direct
                    ? `Direct ${money(s.direct.priceCents)}${s.direct.feeCents ? ` · ${money(s.direct.feeCents)} fee${s.direct.feeStatus === "refunded" ? " (refunded)" : ""}` : ""}`
                    : `${money(s.totalCents)} · ${PAYMENT_LABEL[s.paymentStatus] ?? s.paymentStatus}`}
              </td>
              <td className="pr-3 text-xs">
                {s.meetUrl ? (
                  <span className="font-mono">
                    {s.meetUrl.replace(/^https?:\/\//, "")}
                    {s.attended ? ` · ${s.attended} joins` : ""}
                  </span>
                ) : s.checkIn ? (
                  <>
                    {s.learner} {s.checkIn.learner ?? "—"} · {s.tutor} {s.checkIn.tutor ?? "—"}
                    {s.checkIn.flagged ? " · possible no-show" : ""}
                  </>
                ) : (
                  "—"
                )}
              </td>
              <td>
                <Link href={`/sessions/${s.threadId}`}>Chat →</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ID_TAG = { pending: ["Waiting", "neutral"], failed: ["Not approved", "outline"], verified: ["Approved", "accent-2"] } as const;

/** New independent tutors (decided 2026-12-02: approved by hand, no Stripe Identity). Tutor, area, mode, rate, Google, status; Approve / Don't approve. */
async function IdChecks({ actor }: { actor: Awaited<ReturnType<typeof requireOnboarded>> }) {
  const rows = await idChecks(actor);
  if (!rows.length) return <p className="muted m-0">No independent tutors yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="text-left">
            {["Tutor", "Area", "Mode", "Rate", "Google Meet", "Status", ""].map((h) => (
              <th key={h} scope="col" className="py-2 pr-3 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className="border-t border-divider align-top">
              <td className="py-2 pr-3">
                <Link href={`/tutors/${t.id}?path=independent`}>{t.name}</Link>
              </td>
              <td className="py-2 pr-3">{t.area ?? "—"}</td>
              <td className="py-2 pr-3">{t.offers}</td>
              <td className="py-2 pr-3">{t.rateCents ? `$${t.rateCents / 100}/hr` : "Free"}</td>
              <td className="py-2 pr-3">{t.googleConnected ? "✓ Connected" : "Optional"}</td>
              <td className="py-2 pr-3">
                <Tag tone={ID_TAG[t.idStatus][1]}>{ID_TAG[t.idStatus][0]}</Tag>
                <span className="muted mt-1 block text-xs">
                  {t.idStatus === "pending"
                    ? t.missing.length
                      ? `Still to do: ${t.missing.join(", ")}`
                      : "Ready to review"
                    : t.idStatus === "failed"
                      ? "Asked to update their profile"
                      : t.listed
                        ? "Approved · listed"
                        : `Approved · hidden until setup done (${t.missing.join(", ")})`}
                </span>
              </td>
              <td className="py-2 text-right whitespace-nowrap">
                {t.idStatus !== "verified" && (
                  <ActionButton action={verifyIdAction.bind(null, t.id)} variant="primary" confirm={`Approve ${t.name}? Learners can find them once their setup is done.`}>
                    Approve
                  </ActionButton>
                )}{" "}
                {t.idStatus !== "failed" && (
                  <ActionButton action={rejectIdAction.bind(null, t.id)} variant="ghost" confirm={`Don't approve ${t.name} yet? They'll get an email asking them to update their profile.`}>
                    Don&apos;t approve
                  </ActionButton>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted text-xs">
        Open each new tutor&apos;s profile and check their subjects, area, headline and age, and parent consent if they&apos;re under 18. Approve them
        before learners can find them.
      </p>
    </div>
  );
}
