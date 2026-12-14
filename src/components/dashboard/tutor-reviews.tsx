import type { Path } from "@prisma/client";
import Link from "next/link";
import { ReviewRespond } from "@/components/dashboard/review-respond";
import { Card, Tag } from "@/components/ui/primitives";
import { reviewsFor } from "@/server/services/reviews";
import { timeAgo } from "@/lib/format";

/**
 * The tutor's newest reviews on one path (decision Q1, wireframe 3d), each with Accept, Reply (one public reply,
 * editable) and Report review. Tutors can't hide or delete reviews. Nothing shows before the first review.
 */
export async function TutorReviews({ tutorId, path, tutorName }: { tutorId: string; path: Path; tutorName: string }) {
  const { reviews, nextCursor } = await reviewsFor(tutorId, path, { take: 3 });
  if (reviews.length === 0) return null;
  return (
    <Card kicker="Reviews" className="mb-6 gap-3 p-5">
      {reviews.map((r) => (
        <article key={r.id} aria-label={`Review from a ${r.reviewerLabel}`} className="flex flex-col gap-1.5 border-t border-divider pt-3 first-of-type:border-t-0 first-of-type:pt-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {r.stars ? (
              <span role="img" aria-label={`${r.stars} out of 5 stars`} className="tracking-[2px] text-accent-700">
                {"★".repeat(r.stars)}
                {"☆".repeat(5 - r.stars)}
              </span>
            ) : (
              <span className="muted text-xs">Comment only</span>
            )}
            <span className="card-meta">
              {r.reviewerLabel} · {timeAgo(r.createdAt)}
            </span>
          </div>
          {r.comment && <span className="text-sm">&ldquo;{r.comment}&rdquo;</span>}
          {r.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {r.tags.map((t) => (
                <Tag key={t} tone="neutral">
                  {t}
                </Tag>
              ))}
            </div>
          )}
          <ReviewRespond reviewId={r.id} accepted={r.accepted} reply={r.reply} tutorName={tutorName} school={path === "school"} />
        </article>
      ))}
      <span className="muted flex flex-wrap justify-between gap-2 text-xs">
        Accepting says thanks on your profile. You can post one public reply per review. Reviews can&apos;t be removed, but you can report one.
        {nextCursor && <Link href={`/tutors/${tutorId}#reviews`}>See all reviews</Link>}
      </span>
    </Card>
  );
}
