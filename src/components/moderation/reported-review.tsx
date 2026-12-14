import { ActionButton } from "@/components/staff/action-button";
import type { ActionResult } from "@/server/errors";
import type { ReviewAction, reviewForModerators } from "@/server/services/reviews";

type Review = NonNullable<ReturnType<typeof reviewForModerators>>;
type Act = (action: ReviewAction) => () => Promise<ActionResult<{ toast: string }>>;

/**
 * A reported review, for school staff (school reviews) and Trust & Safety (independent ones): the reviewer label
 * rather than the name, what the profile shows and the original text, and Hide comment / Hide review / Hide reply /
 * Restore. `act` binds a server action to the report and the chosen action.
 */
export function ReportedReview({ review: r, act }: { review: Review; act: Act }) {
  const anyHidden = r.hidden || r.commentHidden || r.replyHidden;
  return (
    <div className="flex flex-col gap-1.5 border border-divider p-3 text-sm">
      <span className="card-meta">
        {r.stars ? `${"★".repeat(r.stars)}${"☆".repeat(5 - r.stars)}` : "Comment only"} · {r.reviewerLabel}
        {r.hidden ? " · review hidden" : ""}
      </span>
      {r.tags.length > 0 && <span className="muted text-xs">{r.tags.join(" · ")}</span>}
      {r.comment && (
        <span>
          Comment{r.commentHidden ? " (hidden)" : ""}: &ldquo;{r.comment}&rdquo;
        </span>
      )}
      {r.commentOriginal && <span className="muted text-xs">As typed: &ldquo;{r.commentOriginal}&rdquo;</span>}
      {r.reply && (
        <span>
          Tutor&apos;s reply{r.replyHidden ? " (hidden)" : ""}: &ldquo;{r.reply}&rdquo;
        </span>
      )}
      {r.replyOriginal && <span className="muted text-xs">As typed: &ldquo;{r.replyOriginal}&rdquo;</span>}
      <div className="flex flex-wrap gap-2 pt-1">
        {r.comment && !r.commentHidden && <ActionButton action={act("hide_comment")}>Hide comment</ActionButton>}
        {!r.hidden && (
          <ActionButton action={act("hide_review")} confirm="Hide this whole review? It leaves the profile and the ratings.">
            Hide review
          </ActionButton>
        )}
        {r.reply && !r.replyHidden && <ActionButton action={act("hide_reply")}>Hide reply</ActionButton>}
        {anyHidden && <ActionButton action={act("restore")}>Restore</ActionButton>}
      </div>
    </div>
  );
}
