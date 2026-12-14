"use client";

import clsx from "clsx";
import { useRef, useState, useTransition } from "react";
import { confirmSessionAction, deleteReviewAction, editReviewAction } from "@/app/(app)/sessions/actions";
import { Button } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useDialog } from "@/components/ui/use-dialog";
import { LOW_RATING, REVIEW_MAX, REVIEW_TAGS, STAR_WORDS, hasReview, starLabel, type ReviewTag } from "@/lib/review";

type Outcome = "happened" | "no_show" | "problem";

/** SPEC §5, both paths. */
const OUTCOMES: [Outcome, string][] = [
  ["happened", "It happened"],
  ["no_show", "No-show"],
  ["problem", "Problem"],
];

type Fields = { stars: number; tags: ReviewTag[]; comment: string };

type Props = {
  sessionId: string;
  subjectName: string;
  tutorName: string;
  /** "10th grader · Algebra II · Dec": how the review will show on the tutor's profile. */
  reviewerLabel: string;
  defaultOpen?: boolean;
  independent?: boolean;
  volunteer?: boolean;
  direct?: boolean;
  directFee?: boolean;
};

/**
 * "Confirm it happened & review" (SPEC §5; SPEC_REVIEWS §1, wireframes 3a and 3b). The review fields show only
 * with "It happened", and each is optional. On phones it's a bottom sheet with "Post review" and "Skip, just
 * confirm".
 */
export function ReviewButton({ sessionId, subjectName, tutorName, reviewerLabel, defaultOpen = false, independent = false, volunteer = false, direct = false, directFee = false }: Props) {
  const flash = useToast();
  const { open, setOpen, trigger, dialog } = useDialog(defaultOpen);
  const [outcome, setOutcome] = useState<Outcome>("happened");
  const [fields, setFields] = useState<Fields>({ stars: 0, tags: [], comment: "" });
  const [pending, startTransition] = useTransition();

  const reviewing = outcome === "happened";
  const filled = reviewing && hasReview(fields);
  const firstName = tutorName.split(" ")[0]!;

  const submit = (withReview: boolean) =>
    startTransition(async () => {
      const post = reviewing && withReview;
      const result = await confirmSessionAction(sessionId, {
        outcome,
        stars: post && fields.stars ? fields.stars : null,
        tags: post ? fields.tags : [],
        comment: post ? fields.comment.trim() || null : null,
        note: reviewing ? undefined : fields.comment.trim() || undefined,
      });
      flash(result.ok ? result.toast : result.error);
      if (result.ok) setOpen(false);
    });

  const label = !reviewing ? "Submit report" : filled ? "Confirm & post review" : "Confirm without a review";

  return (
    <>
      <Button ref={trigger} variant="primary" aria-haspopup="dialog" className="w-full py-[9px]" onClick={() => setOpen(true)}>
        Confirm it happened &amp; review
      </Button>
      {open && (
        <div className="dialog-backdrop dialog-sheet" onClick={() => !pending && setOpen(false)}>
          <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="review-title" className="dialog" onClick={(e) => e.stopPropagation()}>
            <h3 id="review-title" className="text-xl">
              How was {subjectName} with {tutorName}?
            </h3>

            <div className="field">
              <span className="field-label" id="review-happened">
                Did the session happen?
              </span>
              <div className="seg" role="radiogroup" aria-labelledby="review-happened">
                {OUTCOMES.map(([value, text]) => (
                  <label key={value} className="seg-opt px-3 text-[13px]">
                    <input type="radio" name="review-happened" checked={outcome === value} onChange={() => setOutcome(value)} />
                    {text}
                  </label>
                ))}
              </div>
            </div>

            {reviewing ? (
              <ReviewFields fields={fields} setFields={setFields} tutorName={tutorName} reviewerLabel={reviewerLabel} />
            ) : (
              <div className="field">
                <label htmlFor="review-note">What happened? (optional)</label>
                <textarea id="review-note" className="input" maxLength={1000} value={fields.comment} onChange={(e) => setFields((f) => ({ ...f, comment: e.target.value }))} />
              </div>
            )}

            <p className="muted m-0 text-xs">
              {volunteer
                ? `Confirming adds this session to the tutor’s volunteer log. "No-show" or "Problem" goes to Trust & Safety.`
                : direct
                  ? `Confirming marks the session done: the payment is between your families. "No-show" or "Problem" goes to Trust & Safety${directFee ? ", and a confirmed no-show refunds the booking fee" : ""}.`
                  : independent
                    ? 'Confirming releases your payment to the tutor. "No-show" or "Problem" holds it and opens a refund review.'
                    : !reviewing
                      ? "School staff will be told privately so they can follow up. No hours go to the teacher."
                      : fields.stars > 0 && fields.stars <= LOW_RATING
                        ? `Confirming sends ${firstName}'s hours to their teacher for sign-off. Low ratings are also shared privately with school staff.`
                        : `Confirming sends ${firstName}'s hours to their teacher for sign-off.`}
            </p>

            {/* Desktop (3a): one button whose label follows what's filled in. */}
            <div className="dialog-actions-wide">
              <Button onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => submit(true)} disabled={pending}>
                {pending ? "Sending…" : label}
              </Button>
            </div>
            {/* Phones (3b): "Post review" and "Skip, just confirm". */}
            <div className="dialog-actions-sheet">
              {reviewing ? (
                <>
                  <Button variant="primary" className="w-full py-3" onClick={() => submit(true)} disabled={pending || !filled}>
                    {pending ? "Sending…" : "Post review"}
                  </Button>
                  <Button variant="ghost" className="w-full py-3" onClick={() => submit(false)} disabled={pending}>
                    Skip, just confirm
                  </Button>
                </>
              ) : (
                <Button variant="primary" className="w-full py-3" onClick={() => submit(true)} disabled={pending}>
                  {pending ? "Sending…" : "Submit report"}
                </Button>
              )}
              <Button variant="ghost" className="w-full" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** "Edit review" on the session panel for 7 days (decision Q2): the same fields, plus Delete. */
export function EditReviewButton({ reviewId, tutorName, reviewerLabel, initial }: { reviewId: string; tutorName: string; reviewerLabel: string; initial: { stars: number | null; tags: string[]; comment: string | null } }) {
  const flash = useToast();
  const { open, setOpen, trigger, dialog } = useDialog(false);
  const start = (): Fields => ({ stars: initial.stars ?? 0, tags: initial.tags.filter((t): t is ReviewTag => (REVIEW_TAGS as readonly string[]).includes(t)), comment: initial.comment ?? "" });
  const [fields, setFields] = useState<Fields>(start);
  const [pending, startTransition] = useTransition();

  const save = () =>
    startTransition(async () => {
      const result = await editReviewAction(reviewId, { stars: fields.stars || null, tags: fields.tags, comment: fields.comment.trim() || null });
      flash(result.ok ? result.toast : result.error);
      if (result.ok) setOpen(false);
    });
  const remove = () => {
    if (!window.confirm(`Delete your review of ${tutorName}? The session stays confirmed.`)) return;
    startTransition(async () => {
      const result = await deleteReviewAction(reviewId);
      flash(result.ok ? result.toast : result.error);
      if (result.ok) setOpen(false);
    });
  };

  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        aria-haspopup="dialog"
        className="self-start px-0 text-[13px]"
        onClick={() => {
          setFields(start());
          setOpen(true);
        }}
      >
        Edit review
      </Button>
      {open && (
        <div className="dialog-backdrop dialog-sheet" onClick={() => !pending && setOpen(false)}>
          <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="edit-review-title" className="dialog" onClick={(e) => e.stopPropagation()}>
            <h3 id="edit-review-title" className="text-xl">
              Edit your review
            </h3>
            <ReviewFields fields={fields} setFields={setFields} tutorName={tutorName} reviewerLabel={reviewerLabel} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className="mr-auto" onClick={remove} disabled={pending}>
                Delete review
              </Button>
              <Button onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button variant="primary" onClick={save} disabled={pending || !hasReview(fields)}>
                {pending ? "Saving…" : "Save review"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Stars, quick tags and the comment (SPEC_REVIEWS §1), each optional, and the privacy note. */
function ReviewFields({ fields, setFields, tutorName, reviewerLabel }: { fields: Fields; setFields: React.Dispatch<React.SetStateAction<Fields>>; tutorName: string; reviewerLabel: string }) {
  const firstName = tutorName.split(" ")[0]!;
  const toggleTag = (t: ReviewTag) => setFields((f) => ({ ...f, tags: f.tags.includes(t) ? f.tags.filter((x) => x !== t) : [...f.tags, t] }));
  return (
    <div className="flex flex-col gap-3 border-t border-divider pt-3">
      <StarPicker label={`Rate ${tutorName}`} value={fields.stars} onChange={(stars) => setFields((f) => ({ ...f, stars }))} />

      <div className="field">
        <span className="field-label" id="review-tags">
          Quick tags (optional)
        </span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="review-tags">
          {REVIEW_TAGS.map((t) => (
            <button key={t} type="button" className="chip" aria-pressed={fields.tags.includes(t)} onClick={() => toggleTag(t)}>
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <label htmlFor="review-comment">Comment (optional)</label>
        <textarea
          id="review-comment"
          className="input"
          maxLength={REVIEW_MAX}
          placeholder="What helped? What could be better?"
          aria-describedby="review-count"
          value={fields.comment}
          onChange={(e) => setFields((f) => ({ ...f, comment: e.target.value.slice(0, REVIEW_MAX) }))}
        />
        <span id="review-count" className="muted block text-right text-[11px]" aria-live="polite">
          {fields.comment.length}/{REVIEW_MAX}
        </span>
      </div>

      <p className="muted m-0 text-xs">
        Shows on {firstName}&apos;s profile as &ldquo;{reviewerLabel}&rdquo;, never your name. Phone numbers, emails, links and social handles are removed from comments.
      </p>
    </div>
  );
}

/**
 * Five stars as a radiogroup: each has a label ("4 stars: Great"), arrow keys move between them, and clicking the
 * chosen star again (or "Clear") removes the rating. Large targets for phones (3b).
 */
function StarPicker({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  const move = (n: number) => {
    const next = Math.min(5, Math.max(1, n));
    onChange(next);
    refs.current[next - 1]?.focus();
  };
  const onKey = (e: React.KeyboardEvent, n: number) => {
    const key = { ArrowRight: n + 1, ArrowUp: n + 1, ArrowLeft: n - 1, ArrowDown: n - 1, Home: 1, End: 5 }[e.key];
    if (key === undefined) return;
    e.preventDefault();
    move(key);
  };
  return (
    <div className="field">
      <div className="flex items-baseline justify-between gap-2">
        <span className="field-label" id="review-stars">
          <b className="text-ink">{label}</b> (optional)
        </span>
        {value > 0 && (
          <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-xs text-accent-700 underline" onClick={() => onChange(0)}>
            Clear
          </button>
        )}
      </div>
      <div className="flex items-center gap-1">
        <div role="radiogroup" aria-labelledby="review-stars" className="flex" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              ref={(el) => {
                refs.current[n - 1] = el;
              }}
              type="button"
              role="radio"
              aria-checked={value === n}
              aria-label={starLabel(n)}
              // Roving focus: Tab lands on the chosen star (or the first), arrows move within.
              tabIndex={value ? (value === n ? 0 : -1) : n === 1 ? 0 : -1}
              onMouseEnter={() => setHover(n)}
              onKeyDown={(e) => onKey(e, n)}
              onClick={() => onChange(value === n ? 0 : n)}
              className={clsx("star-btn", n <= shown ? "text-accent-700" : "text-neutral-600")}
            >
              <span aria-hidden>{n <= shown ? "★" : "☆"}</span>
            </button>
          ))}
        </div>
        <span className="muted ml-2 text-sm" aria-hidden>
          {shown ? STAR_WORDS[shown - 1] : ""}
        </span>
      </div>
    </div>
  );
}
