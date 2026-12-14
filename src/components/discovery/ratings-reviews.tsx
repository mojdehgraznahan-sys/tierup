"use client";

import { useState, useTransition } from "react";
import { moreReviewsAction, reportReviewAction } from "@/app/(app)/review-actions";
import { Card, Tag } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { timeAgo } from "@/lib/format";
import { MIN_RATINGS, REVIEWS_SHOWN, type RatingStats } from "@/lib/review";
import type { PublicReview } from "@/server/services/reviews";

type Props = {
  tutorName: string;
  tutorId: string;
  stats: RatingStats;
  first: PublicReview[];
  nextCursor: string | null;
  /** Reports go to school staff (school path) or Trust & Safety (independent). */
  school: boolean;
};

const starString = (n: number) => `${"★".repeat(n)}${"☆".repeat(5 - n)}`;

/**
 * "Ratings & reviews" on the tutor profile (SPEC_REVIEWS §3, wireframe 3c): the average and the 5★–1★ breakdown
 * (shown from MIN_RATINGS ratings, decision Q3), then the reviews newest first, 3 at a time, with "Show all".
 */
export function RatingsReviews({ tutorName, tutorId, stats, first, nextCursor, school }: Props) {
  const flash = useToast();
  const [loaded, setLoaded] = useState(first);
  const [cursor, setCursor] = useState(nextCursor);
  const [all, setAll] = useState(false);
  const [reported, setReported] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  const shownAverage = stats.ratingCount >= MIN_RATINGS;
  const avg = shownAverage ? stats.ratingSum / stats.ratingCount : 0;
  const comments = `${stats.commentCount} comment${stats.commentCount === 1 ? "" : "s"}`;
  const countText = stats.ratingCount
    ? `${stats.ratingCount} rating${stats.ratingCount === 1 ? "" : "s"} · ${comments}`
    : stats.reviewCount
      ? `No ratings yet · ${comments}`
      : "No ratings yet";
  const list = all ? loaded : loaded.slice(0, REVIEWS_SHOWN);

  const showAll = () =>
    startTransition(async () => {
      let next = cursor;
      let more: PublicReview[] = [];
      while (next) {
        const page = await moreReviewsAction(tutorId, next);
        if (!page.ok) {
          flash(page.error);
          return;
        }
        more = [...more, ...page.reviews];
        next = page.nextCursor;
      }
      setLoaded((cur) => [...cur, ...more]);
      setCursor(null);
      setAll(true);
    });

  const report = (id: string) => {
    if (!window.confirm(`Report this review to ${school ? "school staff" : "TierUp's Trust & Safety team"}?`)) return;
    startTransition(async () => {
      const r = await reportReviewAction(id);
      flash(r.ok ? r.toast : r.error);
      if (r.ok) setReported((cur) => [...cur, id]);
    });
  };

  return (
    <section id="reviews" className="flex scroll-mt-4 flex-col gap-3" aria-labelledby="reviews-title">
      <h2 id="reviews-title" className="kicker m-0">
        Ratings &amp; reviews
      </h2>

      <div className="flex flex-wrap items-center gap-7">
        <div className="flex flex-col gap-1">
          <span className="h text-5xl leading-none">{shownAverage ? avg.toFixed(1) : "—"}</span>
          <span
            role="img"
            aria-label={shownAverage ? `${avg.toFixed(1)} out of 5 stars` : stats.ratingCount ? `New: fewer than ${MIN_RATINGS} ratings` : "No ratings yet"}
            className="text-lg tracking-[2px] text-accent-700"
          >
            {starString(shownAverage ? Math.round(avg) : 0)}
          </span>
          <span className="muted text-xs">{countText}</span>
        </div>
        {shownAverage ? (
          <div className="flex max-w-[320px] min-w-[200px] flex-1 flex-col gap-1.5" aria-label="Ratings by stars" role="list">
            {[5, 4, 3, 2, 1].map((n) => {
              const count = stats.counts[n - 1];
              return (
                <div key={n} role="listitem" className="grid grid-cols-[30px_minmax(0,1fr)_24px] items-center gap-2 text-xs" aria-label={`${n} stars: ${count}`}>
                  <span aria-hidden>{n} ★</span>
                  <div className="h-2 bg-neutral-200" aria-hidden>
                    <div className="h-2 bg-accent" style={{ width: `${Math.round((count / stats.ratingCount) * 100)}%` }} />
                  </div>
                  <span className="muted text-right" aria-hidden>
                    {count}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          stats.ratingCount > 0 && <span className="muted max-w-[320px] text-xs">The average shows once {tutorName} has {MIN_RATINGS} ratings.</span>
        )}
      </div>

      {loaded.length === 0 && (
        <Card className="border-dashed p-4 text-sm">
          <span className="muted">No reviews yet. Reviews appear after confirmed sessions.</span>
        </Card>
      )}

      {list.map((r) => (
        <Card key={r.id} className="gap-1.5 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {r.stars ? (
              <span role="img" aria-label={`${r.stars} out of 5 stars`} className="tracking-[2px] text-accent-700">
                {starString(r.stars)}
              </span>
            ) : (
              <span className="muted text-xs">Comment only</span>
            )}
            <span className="card-meta">{r.reviewerLabel}</span>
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
          {r.accepted && <span className="text-xs text-accent-2-700">✓ Accepted by {tutorName}</span>}
          {r.reply && (
            <div className="border-l-2 border-divider pl-2.5 text-[13px]">
              <span className="muted block text-xs">Reply from {tutorName}</span>
              {r.reply}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            {r.mine && <Tag tone="accent">Your review · {timeAgo(new Date(r.createdAt))}</Tag>}
            {!r.mine &&
              (reported.includes(r.id) ? (
                <span className="muted ml-auto text-[11px]">Reported</span>
              ) : (
                <button type="button" className="muted ml-auto cursor-pointer border-0 bg-transparent p-0 text-[11px] underline" onClick={() => report(r.id)} disabled={pending}>
                  Report review
                </button>
              ))}
          </div>
        </Card>
      ))}

      {(loaded.length > REVIEWS_SHOWN || cursor) && (
        <button
          type="button"
          className="cursor-pointer self-start border-0 bg-transparent p-0 text-[13px] text-accent-700 underline"
          aria-expanded={all}
          disabled={pending}
          onClick={() => (all ? setAll(false) : cursor ? showAll() : setAll(true))}
        >
          {pending ? "Loading…" : all ? "Show fewer" : `Show all ${stats.reviewCount} reviews`}
        </button>
      )}

      <p className="muted m-0 text-xs">
        Reviews come from learners after a confirmed session. Stars and comments are both optional, and the average uses stars only. Reviewers are shown by
        grade, not name, and contact details are removed from comments.
      </p>
    </section>
  );
}
