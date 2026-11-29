import Link from "next/link";
import { notFound } from "next/navigation";
import { MessageButton } from "@/components/discovery/message-button";
import { ReportButton } from "@/components/discovery/report-button";
import { Avatar, ButtonLink, Card, Tag } from "@/components/ui/primitives";
import { independentProfile } from "@/server/services/independent-booking";
import { ratingText } from "@/lib/format";

const perHour = (cents: number) => `$${cents / 100}/hr`;

/** Screen 2k: no teacher endorsement; rate, ID check and reviews build trust. */
export async function IndependentProfile({ learnerId, tutorId, subject }: { learnerId: string; tutorId: string; subject?: string }) {
  const tutor = await independentProfile(learnerId, tutorId);
  if (!tutor) notFound();
  const subjectId = tutor.subjects.some((s) => s.id === subject) ? subject : undefined;
  const bookHref = `/tutors/${tutor.id}/book?path=independent${subjectId ? `&subject=${subjectId}` : ""}`;
  const book = tutor.canBook ? (
    <span className="muted text-[13px]">{tutor.canBook}</span>
  ) : (
    <ButtonLink href={bookHref} variant="primary" className="flex-1 py-[9px]">
      See times
    </ButtonLink>
  );

  return (
    <div className="flex flex-col">
      <Link href={`/find?path=independent${subjectId ? `&subject=${subjectId}` : ""}`} className="inline-block pt-6 pb-2 text-[13px]">
        ← Back to results
      </Link>
      <div className="grid items-start gap-9 md:grid-cols-[minmax(0,1fr)_280px]">
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-[18px]">
            <Avatar name={tutor.name} size={84} />
            <div className="flex flex-col gap-1.5">
              <h1>{tutor.name}</h1>
              <span className="muted">
                {[tutor.level, tutor.place, `${tutor.sessionCount} session${tutor.sessionCount === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                <Tag tone="accent-2">Independent</Tag>
                <Tag tone="accent-2">ID-verified</Tag>
                <Tag tone="neutral">{tutor.rating ? `${ratingText(tutor.rating)} (${tutor.rating.count})` : "New"}</Tag>
              </div>
            </div>
          </div>

          {/* Phones: book/message right under the name. */}
          <div className="flex gap-2 md:hidden">
            {book}
            <MessageButton tutorId={tutor.id} subjectId={subjectId} path="independent" className="btn btn-secondary flex-1" />
          </div>

          {tutor.bio && (
            <section>
              <span className="kicker">About</span>
              <p className="mt-1.5 mb-0 text-pretty">{tutor.bio}</p>
            </section>
          )}

          <section>
            <span className="kicker">Subjects &amp; rates</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {tutor.subjects.map((s) => (
                <Tag key={s.id} tone="outline" className="px-3 py-1 text-[13px]">
                  {s.name} · {perHour(s.rateCents)}
                </Tag>
              ))}
            </div>
          </section>

          <section className="flex flex-col gap-2.5">
            <span className="kicker">Recent reviews</span>
            {tutor.reviews.length === 0 && <span className="muted text-sm">No reviews yet.</span>}
            {tutor.reviews.map((r) => (
              <Card key={r.id} className="gap-1 p-3.5">
                <span className="text-sm">&ldquo;{r.text}&rdquo;</span>
                <span className="card-meta">{r.by}</span>
              </Card>
            ))}
          </section>
        </div>

        <Card blueprint className="gap-2.5 md:sticky md:top-4">
          <span className="card-title">Book a session</span>
          <span className="flex items-baseline gap-1">
            <b className="h text-2xl">${tutor.fromCents / 100}</b>
            <span className="muted">/hr · 30 or 60 min</span>
          </span>
          <span className="card-meta">Online · Google Meet</span>
          <span className="text-[13px]">Next open: {tutor.nextOpen ?? "no open times in the next two weeks"}</span>
          <div className="mt-1.5 flex">{book}</div>
          <MessageButton tutorId={tutor.id} subjectId={subjectId} path="independent" />
          <ReportButton againstUserId={tutor.id} path="independent" />
        </Card>
      </div>
    </div>
  );
}
