import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton } from "@/components/staff/action-button";
import { PartialRefund } from "@/components/safety/partial-refund";
import { Card, Tag } from "@/components/ui/primitives";
import { requireOnboarded } from "@/server/policies/session";
import { reviewQueue, safetyReports, safetySessionLog } from "@/server/services/trust-safety";
import { timeAgo } from "@/lib/format";
import { dismissReportAction, pauseAction, refundFullAction, releaseAction, unpauseAction, warnAction } from "./actions";

export const metadata: Metadata = { title: "Trust & Safety" };

type Tab = "reviews" | "reports" | "log";
const TABS: [Tab, string][] = [
  ["reviews", "Refund reviews"],
  ["reports", "Reports"],
  ["log", "Sessions"],
];
type Props = { searchParams: Promise<{ tab?: string }> };

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const time = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(d);

/** TierUp's Trust & Safety console: the independent (paid) path only. */
export default async function SafetyPage({ searchParams }: Props) {
  const actor = await requireOnboarded(["trust_safety"]);
  const raw = (await searchParams).tab;
  const tab: Tab = raw === "reports" || raw === "log" ? raw : "reviews";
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
      {tab === "log" && <Log actor={actor} />}
    </div>
  );
}

function Reviews({ reviews }: { reviews: Awaited<ReturnType<typeof reviewQueue>> }) {
  if (!reviews.length) return <p className="muted m-0">No paid sessions waiting for a review.</p>;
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
            <Tag tone="accent-2">On hold · {money(r.totalCents)} paid</Tag>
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
            <dt className="muted">Tutor&apos;s share</dt>
            <dd className="m-0">{money(r.tutorCents)}</dd>
          </dl>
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

const PAYMENT_LABEL: Record<string, string> = { held: "Held", captured: "Released", disputed: "On hold", refunded: "Refunded", pending: "Unpaid", none: "None" };

async function Log({ actor }: { actor: Awaited<ReturnType<typeof requireOnboarded>> }) {
  const sessions = await safetySessionLog(actor);
  if (!sessions.length) return <p className="muted m-0">No paid sessions yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="text-left">
            {["When (Eastern)", "Tutor → learner", "Subject", "Status", "Payment", "Meet", ""].map((h) => (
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
              <td className="pr-3">{s.status}</td>
              <td className="pr-3">
                {PAYMENT_LABEL[s.paymentStatus] ?? s.paymentStatus} · {money(s.totalCents)}
              </td>
              <td className="pr-3">{s.meetUrl ? `single-use${s.attended ? ` · ${s.attended} joins` : ""}` : "—"}</td>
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
