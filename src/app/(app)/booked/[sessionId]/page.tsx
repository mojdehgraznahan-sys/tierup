import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ReportButton } from "@/components/discovery/report-button";
import { CheckInBox } from "@/components/sessions/check-in-box";
import { CopyButton } from "@/components/ui/copy-button";
import { ButtonLink, Card, Tag } from "@/components/ui/primitives";
import { requireOnboarded } from "@/server/policies/session";
import { bookedView } from "@/server/services/booking";
import { googleCalendarUrl, receiptUrl } from "@/server/services/independent-sessions";
import { readPayInstructions } from "@/server/services/pay-instructions";
import { isMinor } from "@/server/policies/independent";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Booked" };

type Props = { params: Promise<{ sessionId: string }> };

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Booking confirmation (SPEC §4): a school space, a library, or a one-time Google Meet. */
export default async function BookedPage({ params }: Props) {
  const user = await requireOnboarded(["learner", "tutor"]);
  const { sessionId } = await params;
  const s = await bookedView(user.id, sessionId);
  if (!s) notFound();
  // Not paid yet: the learner finishes at checkout.
  if (s.awaitingPayment && s.asLearner) redirect(`/checkout/${s.id}`);
  const sessionHref = `/sessions/${s.threadId}`;
  const receipt = s.paid && s.asLearner ? await receiptUrl(s.id) : null;
  // Paid directly: an 18+ learner sees the tutor's family's payment instructions here (a minor's parent sees them on
  // their own pay link, never the minor). Every read is logged.
  const learnerAdult = s.asLearner && !isMinor((await db.user.findUnique({ where: { id: user.id }, select: { birthDate: true } }))?.birthDate ?? null);
  const instructions =
    s.direct && s.direct.feePaid && s.asLearner && learnerAdult && !s.direct.parentPays && s.status !== "cancelled"
      ? await readPayInstructions({ kind: "learner", userId: user.id, sessionId: s.id }, s.tutorId).catch(() => null)
      : null;
  const renderedAt = Date.now();
  const checkIn = s.checkIn && (
    <CheckInBox
      sessionId={s.id}
      state={s.checkIn}
      learnerName={s.asLearner ? "You" : s.otherName}
      tutorName={s.asLearner ? s.otherName : "You"}
      renderedAt={renderedAt}
    />
  );
  const receiptLink = receipt && (
    <a href={receipt} target="_blank" rel="noreferrer" className="btn btn-ghost">
      Receipt
    </a>
  );

  return (
    <div className="mx-auto flex max-w-[620px] flex-col gap-[18px] py-14">
      <div className="flex flex-wrap items-center gap-2">
        <span className="kicker">Booked</span>
        {s.paid && <Tag tone="accent-2">✓ Paid · {money(s.paid.totalCents)}</Tag>}
        {s.volunteer && <Tag tone="neutral">Free · volunteer tutor</Tag>}
        {s.direct && <Tag tone="accent-2">Pay directly · {money(s.direct.priceCents)}</Tag>}
        {s.direct?.feePaid && <Tag tone="accent">✓ {money(s.direct.feeCents)} booking fee paid</Tag>}
      </div>
      <h1>You&apos;re set with {s.otherName}</h1>
      <span className="muted text-base">
        {s.subjectName} · {s.when} · {s.durationMin} min
      </span>
      {s.status === "cancelled" && <p className="m-0 border border-divider bg-accent-100 px-3 py-2 text-sm">This session was cancelled.</p>}
      {s.direct && s.status !== "cancelled" && (
        <Card className="gap-2 p-5">
          <span className="kicker">Paid directly · {money(s.direct.priceCents)} to {s.asLearner ? `${s.otherName}'s family` : "you, from the learner's family"}</span>
          {s.asLearner ? (
            s.direct.parentPays ? (
              <p className="m-0 text-sm">{s.otherName}&apos;s family&apos;s payment instructions went to your parent. TierUp doesn&apos;t handle or refund direct payments.</p>
            ) : instructions?.text ? (
              <>
                <p className="m-0 text-base font-semibold">{instructions.text}</p>
                <span className="muted text-xs">How to pay {s.otherName}&apos;s family. TierUp doesn&apos;t handle or refund direct payments.</span>
              </>
            ) : (
              <p className="m-0 text-sm">The payment instructions aren&apos;t available. Contact TierUp before paying.</p>
            )
          ) : (
            <p className="m-0 text-sm">The learner&apos;s family pays your family directly, as arranged. TierUp doesn&apos;t handle this payment.</p>
          )}
        </Card>
      )}

      {s.kind === "online" && (
        <Card blueprint className="gap-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <span className="card-title">{s.meetUrl ? "One-time Google Meet created" : "Setting up your Google Meet"}</span>
            <Tag tone={s.path === "independent" ? "accent-2" : "accent"}>Single-use</Tag>
          </div>
          {s.meetUrl ? (
            <>
              <div className="border border-divider bg-surface px-3 py-2.5 font-mono text-sm break-all">{s.meetUrl.replace(/^https?:\/\//, "")}</div>
              <div className="muted grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-2.5 text-xs">
                <span>Opens 10 min before start</span>
                <span>Expires when the session ends</span>
                <span>Only you and {s.otherName} can join</span>
                <span>Added to both calendars</span>
              </div>
            </>
          ) : (
            <p className="m-0 text-sm">We&apos;re creating your private Meet link. It&apos;ll show here and arrive by email in a few minutes.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {s.meetUrl && <CopyButton text={s.meetUrl} className="btn btn-secondary" />}
            <ButtonLink href={sessionHref} variant="primary">
              Go to session
            </ButtonLink>
            {receiptLink}
          </div>
          {s.meetUrl && s.path === "independent" && (
            <a
              href={googleCalendarUrl({ title: `${s.subjectName} with ${s.tutorName} (TierUp)`, startsAt: s.startsAt, durationMin: s.durationMin, meetUrl: s.meetUrl })}
              target="_blank"
              rel="noreferrer"
              className="text-[13px]"
            >
              Add to Google Calendar
            </a>
          )}
        </Card>
      )}

      {s.kind === "library" && (
        <Card blueprint className="gap-2 p-5">
          <span className="card-title">Meet at {s.place?.name ?? s.location}</span>
          <span className="card-meta">Public library · meet in the open study area or a booked study room</span>
          <span className="text-[13px]">
            Check in on the app when you both arrive.{s.parentSees ? " A parent can see your check-in." : ""}
          </span>
          {checkIn}
          <div className="flex flex-wrap gap-2">
            {s.place && (
              <a href={s.place.directionsUrl} target="_blank" rel="noreferrer" className="btn btn-secondary">
                Directions
              </a>
            )}
            <ButtonLink href={sessionHref} variant="primary">
              Go to session
            </ButtonLink>
            {receiptLink}
          </div>
        </Card>
      )}

      {s.kind === "school_space" && (
        <Card blueprint className="gap-2 p-5">
          <span className="card-title">
            Meet at {s.location ?? "school"}
            {s.schoolName ? ` · ${s.schoolName}` : ""}
          </span>
          <span className="card-meta">Free · in person at school</span>
          <span className="text-[13px]">
            {s.asLearner
              ? `Check in on the app when you arrive. After the session, confirm it happened so ${s.otherName}'s hours go to their teacher.`
              : "Check in on the app when you arrive. Your hours go to your teacher once the session is confirmed."}
          </span>
          {checkIn}
          <ButtonLink href={sessionHref} variant="primary" className="self-start">
            Go to session
          </ButtonLink>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/home">← Back home</Link>
        {s.path === "independent" && s.asLearner && (
          <ReportButton againstUserId={s.tutorId} threadId={s.threadId} className="text-[13px] text-neutral-700" />
        )}
      </div>
    </div>
  );
}
