"use client";

import { useState, useTransition } from "react";
import { acceptReviewAction, deleteReplyAction, replyReviewAction, reportReviewAction } from "@/app/(app)/review-actions";
import { Button } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { REVIEW_MAX } from "@/lib/review";

/** Accept (once), one public reply (post, edit, delete) and Report review, for the reviewed tutor. */
export function ReviewRespond({ reviewId, accepted, reply, tutorName, school }: { reviewId: string; accepted: boolean; reply: string | null; tutorName: string; school: boolean }) {
  const flash = useToast();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(reply ?? "");
  const run = (fn: () => Promise<{ ok: true; toast: string } | { ok: false; error: string }>, after?: () => void) =>
    startTransition(async () => {
      const r = await fn();
      flash(r.ok ? r.toast : r.error);
      if (r.ok) after?.();
    });
  const fieldId = `reply-${reviewId}`;

  return (
    <div className="flex flex-col gap-2">
      {accepted && <span className="text-xs text-accent-2-700">✓ Accepted by {tutorName}</span>}
      {reply && !editing && (
        <div className="border-l-2 border-divider pl-2.5 text-[13px]">
          <span className="muted block text-xs">Your reply</span>
          {reply}
        </div>
      )}
      {editing ? (
        <div className="field">
          <label htmlFor={fieldId}>{reply ? "Edit your reply" : "Your reply (public)"}</label>
          <textarea id={fieldId} className="input" maxLength={REVIEW_MAX} value={text} onChange={(e) => setText(e.target.value)} />
          <span className="muted block text-right text-[11px]" aria-live="polite">
            {text.length}/{REVIEW_MAX}
          </span>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => setEditing(false)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="primary" disabled={pending || !text.trim()} onClick={() => run(() => replyReviewAction(reviewId, text), () => setEditing(false))}>
              {reply ? "Save reply" : "Post reply"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {!accepted && (
            <Button className="text-[13px]" disabled={pending} onClick={() => run(() => acceptReviewAction(reviewId))}>
              Accept
            </Button>
          )}
          <Button
            className="text-[13px]"
            disabled={pending}
            onClick={() => {
              setText(reply ?? "");
              setEditing(true);
            }}
          >
            {reply ? "Edit reply" : "Reply"}
          </Button>
          {reply && (
            <Button
              variant="ghost"
              className="text-[13px]"
              disabled={pending}
              onClick={() => window.confirm("Delete your reply?") && run(() => deleteReplyAction(reviewId))}
            >
              Delete reply
            </Button>
          )}
          <button
            type="button"
            className="muted ml-auto cursor-pointer border-0 bg-transparent p-0 text-[11px] underline"
            disabled={pending}
            onClick={() => window.confirm(`Report this review to ${school ? "school staff" : "TierUp's Trust & Safety team"}?`) && run(() => reportReviewAction(reviewId))}
          >
            Report review
          </button>
        </div>
      )}
    </div>
  );
}
