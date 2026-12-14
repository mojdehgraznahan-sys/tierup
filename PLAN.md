# PLAN: handoff v3 (2026-12-13): ratings and reviews

Source: `design_handoff_tierup/2026-12-13/tierup-handoff-v3/`. **Part B** (`SPEC_REVIEWS.md`, `PROMPTS_REVIEWS.md`,
wireframes round 3, 3a–3d, and the prototype's review popup and profile section) is the source of truth for this plan.

Earlier plans: `PLAN-offerings.md` (handoff 2026-12-02, done), `PLAN-no-stripe.md`, `PLAN-volunteer.md`, `PLAN-v2.md`.

---

## 0. What v3 contains, and what's already built

| v3 part | Status |
|---|---|
| **Part A: offerings** (`SPEC_OFFERINGS.md`, `PROMPTS_OFFERINGS.md`) | **Already built.** `SPEC_OFFERINGS.md` is byte-identical to the 2026-12-02 `FEATURE_SPEC.md`, built in M1–M5 (`PLAN-offerings.md`). The public pages and Design Board are unchanged too. The prototype and wireframes differ only in the review screens. Production then moved to no Stripe (`PLAN-no-stripe.md`), with tutors approved by hand and no $1 fee for now. Those decisions stand, and **nothing in Part A is planned here**. |
| **Part B: ratings and reviews** | **New.** This plan. |

**Where reviews are today:**
- **Rows:** a `Review` row is written whenever the learner answers "Did the session happen?" (`completeAndReview()` in
  `lifecycle.ts`). That includes no-shows and problems. It holds `happened` (yes / no_show / cut_short), `stars`
  (required unless no-show), `tags` and `comment`.
- **Where it's read:** about a dozen places use the row as "the learner answered", either as `review: { is: null }` or
  through `review.happened`.
  - **Queries:** `sessions.ts` (awaitingReview), `independent-sessions.ts` (confirm nudges, auto-confirm), `discovery.ts`
    (`ratings()` and the profile reviews).
  - **Pages and features:** `profile-page.ts`, `independent-booking.ts`, `profile-strength.tsx`, `trust-safety.ts`,
    `transcript-archive.ts`, `messaging.ts` and `session-panel.tsx`.
- **What's shown:**
  - **Cards:** "★ 4.8 (13)" or "New tutor".
  - **Profile:** "Recent reviews", the last 5 comments.
  - **Low ratings** (2★ or less) open a private report to staff or Trust & Safety.
- **⚠ A live safety gap:** review comments go onto the public profile **without the contact-detail filter** that chats
  have. A comment with a phone number or a Snap handle is public today. Fixing it is the first job of R1.

## 1. The model change: the outcome goes on the session, the review is only the review

The v3 rule is "a review exists only if it has stars, a comment or tags", so the "did it happen?" answer can't live
on `Review` any more.

- **The outcome lives on the session for both paths:** `TutoringSession.confirmation` (happened / no_show / problem / auto)
  plus `confirmedAt`. Both already exist and the independent path already sets them; the school path starts setting them too.
  Every `review: { is: null }` that means "the learner hasn't answered" becomes `confirmation: null`.
- **Review** keeps `sessionId @unique`, `learnerId`, `stars`, `tags` and `comment`, and gains:
  - `tutorId` and `path`, copied from the session (indexed for profile queries; the path keeps school and independent
    reviews apart).
  - `commentOriginal`: the comment as typed, before personal details were removed (moderators only, like
    `Message.originalBody`). The public `comment` is the redacted text (decision Q9).
  - `commentStatus` (visible / hidden), default visible.
  - **The tutor's response** (decision Q1): `acceptedAt` (the tutor's "Accepted"), and one public `reply` (≤ 500,
    redacted the same way, with `replyOriginal`), `replyAt` and `replyStatus` (visible / hidden).
  - `status` (visible / hidden), default visible.
  - `reviewerLabel`, fixed when posted: "10th grader · Algebra II · Oct". With no grade (college or adult independent
    learners): "College student · Calculus · Oct".
  - `updatedAt`.
  - Drops `happened`.
- **CHECK constraints** (raw SQL in the migration): `stars IS NULL OR stars BETWEEN 1 AND 5`; at least one of stars,
  comment or tags; `char_length(comment) <= 500`; `char_length(reply) <= 500`.
- **Reports:** `Report.reviewId` (nullable), instead of the spec's separate `ReviewReport`. Reports already have the
  staff and Trust & Safety queues, path scoping, alert emails and actions, so a review report is a report with a
  `reviewId` (§9, Q6).
- **Rating stats:** computed with one grouped query per (tutor, path): count, sum, the 5★…1★ counts and the comment count.
  It's always exact, with nothing to keep in sync, so the spec's "recalculate in the same transaction" holds trivially.
  It runs over visible reviews only. Cached columns can come later if it gets slow (§9, Q7).

**Migration `reviews_v3`, in order:**
1. Copy each school session's outcome from its `Review.happened` to `TutoringSession.confirmation` / `confirmedAt`
   (yes → happened, no_show → no_show, cut_short → problem), where it isn't set yet.
2. Fill `tutorId`, `path` and `reviewerLabel` (from the learner's grade, the subject and the review month).
3. Delete review rows that weren't reviews: `happened ≠ yes`, or nothing in stars, comment and tags.
4. **Remove personal details from every existing comment** (decision Q9): the original goes to `commentOriginal`, the
   public text gets "[removed]" in place of each detail, and a match opens a moderation report. This closes the safety
   gap for comments already posted.
5. Drop `Review.happened` and add the CHECK constraints.

## 2. Server rules (SPEC_REVIEWS §2 and §5), and where each lives

All of these go in a new `src/server/services/reviews.ts`; the pure parts go in `src/lib/review.ts`.

| Rule | Enforced in |
|---|---|
| One review per session; only the session's learner; only when the outcome is **happened** | `postReview()` (and `@unique sessionId`) |
| Stars 1–5 or none; comment ≤ 500 after trimming; tags from the fixed list; at least one present | a zod schema in `src/lib/review.ts` + the DB CHECKs |
| **Personal details are removed from comments, not held** (decision Q9): phone numbers, emails, @handles, $cashtags, links and street addresses become "[removed]", and the rest posts. The original is kept for moderators. Any match, including phrases with no details ("text me", "venmo"), opens a moderation report. | `postReview()` / `editReview()` / `replyToReview()`, with `redactContactInfo()` and `detectContactInfo()` from `src/lib/moderation.ts`, extended with links and street addresses |
| The average uses **stars only**; comment-only and tag-only reviews show but don't count | `ratingStats()` |
| Public queries return only `status = visible`, the comment only when `commentStatus = visible`, and **never the learner id** | `reviewsFor(tutorId, path, cursor)` returns a DTO without ids |
| Edit or delete your own review for 7 days | `editReview()` / `deleteReview()` (Q2) |
| Report a review → school staff (school path) or Trust & Safety (independent path); tutors can report but not delete | `reportReview()` → `Report` with `reviewId`, the `path` from the review |
| Moderators hide the comment, hide the whole review, or restore it; data isolation as for every report | `moderation.ts` (school staff) and `trust-safety.ts` (T&S), scoped by path and school |
| Low ratings (2★ or less) still open a private report, as today | `postReview()` |
| **The tutor accepts and replies** (decision Q1): only the reviewed tutor; one reply per review, which they can edit or delete; "Accepted" can't be undone. Tutors still can't hide or delete reviews. | `acceptReview()` / `replyToReview()` / `deleteReply()` |
| **The average shows from 3 ratings** (decision Q3); before that, "New · {n} ratings" | `ratingStats()` + `ratingText()` |
| **The learner's parent gets a copy of the review** (decision Q5): by email, to the parent address on file (consent parent, or the school path's FYI parent, unless they turned FYI emails off). On the independent path it's also shown on the parent's `/pay/<token>` page for that session. | `postReview()` → `reviewParentEmail` |

**Confirming and reviewing in one step:**
- `completeAndReview()` becomes `confirmSession()`: the outcome, hours (school), the payment release (Stripe), the volunteer
  log and direct handling, all unchanged.
- In the same transaction, `postReview()` runs only when the outcome is "happened" and at least one field is filled.
- Confirming without a review is now allowed. "Problem" and "No-show" no longer take stars.

## 3. Milestones (match PROMPTS_REVIEWS.md prompts 2–4)

### R1: Data model, rules, moderation (prompt 2)
- **Schema:** the schema change and the `reviews_v3` migration (§1).
- **`src/lib/review.ts`:** the tag list (unchanged: Explained clearly, Patient, On time, Prepared), the star words
  (Poor, Fair, Good, Great, Excellent), `reviewerLabel()` and the input schema.
- **`src/server/services/reviews.ts`:** `postReview`, `editReview`, `deleteReview`, `reviewsFor` (cursor, newest first),
  `ratingStats`, `reportReview`, and the tutor's `acceptReview`, `replyToReview` and `deleteReply`.
- **`src/lib/moderation.ts`:** `redactContactInfo()` also removes links and street addresses. It's shared with chat,
  so chats get them removed too.
- **Emails:**
  - **The parent's copy of the review** (Q5).
  - **"{Tutor} replied to your review"** to the learner, in-app with the email following the existing unread-email
    timing.
- **`lifecycle.ts`:** `confirmSession()` (§2). The school path sets `confirmation` too.
- **Every `review: { is: null }` / `review.happened` use** (§0) moves to the session outcome:
  - `sessions.ts`, `independent-sessions.ts`, `trust-safety.ts`, `transcript-archive.ts`, `messaging.ts`,
    `profile-strength.tsx`.
  - `discovery.ts`, `profile-page.ts` and `independent-booking.ts` read ratings and reviews through `reviews.ts`.
- **Moderation:**
  - Redaction reports and review reports show in the staff Reports tab (school) and the Trust & Safety Reports tab
    (independent), with **Hide comment**, **Hide review** and **Restore**.
  - Reports on reviews show the comment text, with the reviewer label rather than the name. Moderators also see the
    original, unredacted comment and reply, and can hide the reply on its own.
- **Tests:**
  - Every rule in §2, with stats arithmetic (stars-only, comment-only, tags-only, hidden).
  - Isolation (school staff never see independent reviews, and Trust & Safety never sees school reviews).
  - The migration backfill, including an old comment with a phone number becoming redacted.
  - Redaction of each kind of personal detail in comments and replies.
  - The tutor's accept and reply rules (only their own reviews; one reply, editable).
  - The parent's copy.
  - The new outcome field on the school path (hours, nudges and awaiting-review still right).

### R2: The review popup, desktop and phone (prompt 3; SPEC_REVIEWS §1, wireframes 3a and 3b)
- **`review-button.tsx`:**
  - **"Did the session happen?":** It happened / No-show / Problem.
  - **Only with "It happened":**
    - **"Rate {Tutor} (optional)":** a radiogroup of 5 stars. Each has an aria-label ("4 stars: Great"), and arrow keys
      move between them. The word for the chosen level sits beside them. Clicking the chosen star again, or "Clear",
      removes it.
    - **"Quick tags (optional)":** toggle buttons with `aria-pressed`.
    - **"Comment (optional)":** at most 500 characters, with a live counter.
    - **The privacy note** with the real reviewer label ("Shows on Maya's profile as '10th grader · Algebra II · Oct',
      never your name").
  - **The note per path** (as today: hours sign-off, payment release, volunteer log, direct payment).
  - **The button:** "Confirm & post review" / "Confirm without a review" / "Submit report" (fields hidden).
- **The toast:**
  - adds "Your review is on {Tutor}'s profile."
  - when details were removed: "We removed contact details from your comment."
- **Phones (3b):** a bottom sheet with large star targets, the comment box, "Post review" and "Skip, just confirm".
- **Edit or delete** (if Q2 is yes): "Edit review" on the session panel for 7 days, reopening the same form.
- **Session panel:** "Your review" shows the stars or "Comment only", the tags, the comment as posted (redacted), "✓
  Accepted by {Tutor}", and the tutor's reply.
- **Copy:** the "How did it go?" nudge email (already sent at the end and 24 h later on both paths) mentions the
  optional review. That covers the spec's reminder question (Q4).

### R3: Showing reviews (prompt 4; SPEC_REVIEWS §3, wireframes 3c and 3d)
- **The profile's "Ratings & reviews" section** (a new `ratings-reviews.tsx`, replacing "Recent reviews" in
  `profile-view.tsx`):
  - **The summary:** the average to one decimal, 5 stars filled to the rounded average (`role="img"`, "4.8 out of
    5 stars"), and "{n} ratings · {m} comments".
  - **The breakdown:** 5★ to 1★ bars with counts.
  - **Cards, newest first:** stars or "Comment only", the reviewer label, the comment in quotes, tag chips, and "Report
    review". The viewer's own review reads "Your review · just now". 3 are shown, then "Show all {n} reviews" (paged
    from `reviewsFor`) and "Show fewer".
  - **When empty:** "No reviews yet. Reviews appear after confirmed sessions." Plus the footer note on how reviews work.
- **Cards and Match me:** `ratingText()` becomes "★ 4.8 (13)" or "New · no ratings yet" (with the Q3 minimum). The
  reason reads "Rated 4.8 by 13 students" on both paths.
- **Tutor dashboards (both paths):**
  - **A "★ 4.8 · 13 ratings" button** that opens the public profile at `#reviews`.
  - **A "Reviews" card** listing new reviews, each with **Accept** and **Reply** (one reply, editable), and "Report review".
- **Profile cards:** "✓ Accepted by {Tutor}" and "Reply from {Tutor}" under the review, when given.
- **The parent's `/pay/<token>` page:** shows their child's review of that session (Q5).
- **Playwright** (`tests/e2e/reviews.spec.ts`), the seven flows in prompt 4:
  1. Stars only: the average and count update.
  2. A comment only: "Comment only", and the average is unchanged.
  3. Nothing filled in: confirmed, no review.
  4. A comment with a phone number: the number shows as "[removed]", and the rest of the comment and the stars post.
  5. A no-show: no review fields, and nothing posted.
  6. A second review on the same session is refused.
  7. Report, then a moderator hides it: it's gone, and the stats update.
  8. The tutor accepts and replies: the reply shows on the profile and the learner's session panel.
- **Visual QA:** the popup, the profile section and the cards against the prototype at 375 and 1280px. Differences go
  in QA.md › Reviews.
- **Seed:** the prototype's rating spread for the demo tutors (Maya 11×5★ + 1×4★, and so on, from its `dist` values),
  with a few comment-only and tag-only reviews.

## 4. Risks
- **The model change (§1) touches about a dozen files.** R1 lands it behind the existing tests, which already cover the
  outcomes (hours, payment release, volunteer log, nudges, auto-confirm), before any UI changes.
- **Teen tutors and harsh ratings.** One 1★ on a new tutor is a big swing. The minimum before showing an average (Q3)
  helps, and low ratings keep going privately to staff and Trust & Safety.
- **Redaction catches patterns, not every name.** Phone numbers, emails, handles, links and addresses are caught.
  A full name ("ask for Jordan Lee") can't be detected reliably without false alarms. "Report review" and moderators
  cover what slips through.
- **Anonymity at small schools.** "10th grader · Algebra II · Oct" can identify a learner when a tutor has one 10th-grade
  Algebra student. The label is the spec's; flag it to schools. Q8 is a softer alternative.

## 5. Decisions (answered 2026-12-13)

1. **Tutors respond to reviews:** the tutor can **accept** a review (a thank-you that shows as "✓ Accepted by {Tutor}")
   and post **one public reply**, which they can edit or delete. Comments are public as soon as they're posted; tutors
   can't hide or delete reviews (chosen over "approve before public").
2. **Learners edit or delete their review for 7 days:** yes.
3. **The average shows from 3 ratings:** yes. Until then, "New · {n} ratings". This differs from the prototype on purpose.
4. **The reminder:** the existing "How did it go?" emails get a line about the optional review.
5. **Parents see the reviews their child wrote:** yes. By email to the parent on file, and on the independent path also
   on the parent's `/pay/<token>` page.
6. **Review reports use the existing `Report` model** (plus `reviewId`): yes.
7. **Rating stats are computed by a query:** yes.
8. **The reviewer label "{grade}er · {subject} · {month}":** yes.
9. **Personal details are removed from comments** (and replies) instead of holding the comment: phone numbers, emails,
   @handles, $cashtags, links and street addresses become "[removed]". The original is kept for moderators, and any
   match also opens a moderation report. This applies to existing comments too.
10. **Handoff folders:** keep the dated folders. `design_handoff_tierup/2026-12-02/` (untracked) was deleted. It was an
    exact copy of the 2026-12-02 package, which stays committed as `design_handoff_tierup/offerings/`. v3 lives in
    `design_handoff_tierup/2026-12-13/`.

## 6. Progress
- 2026-12-13: v3 reviewed; Part A already built. This plan written, and all ten questions answered (§5).
- 2026-12-13: **R1 done (not committed).**
  - **Schema:** migration `20261213200000_reviews_v3` (§1 steps 1–5, with the CHECKs). Also adds
    `TutoringSession.confirmationNote`, which holds what a learner writes with "No-show" or "Problem". Reviews no
    longer hold it, and the Trust & Safety queue reads it from here. It also adds `Review.replyEmailedAt`.
    `ReviewVisibility` (visible / hidden) is shared by the review, its comment and its reply.
  - **Services:** `src/server/services/reviews.ts`, with every §2 rule. `lifecycle.confirmSession()` replaces
    `completeAndReview()`. Its input is `{ outcome: happened | no_show | problem, stars?, tags?, comment?, note? }`.
  - **The filter:** `src/lib/moderation.ts` now also removes links and street addresses. That's shared, so chat and
    help requests get it too. It also adds the detection kinds "link" and "street address", so profile text with
    a link is refused.
  - **Emails and moderation:** the parent's copy of the review, and the "replied to your review" job
    (`review-replies`, 15 minutes). Hide comment / Hide review / Hide reply / Restore are in the staff and
    Trust & Safety Reports tabs (`src/components/moderation/reported-review.tsx`).
  - **Tests:** `tests/integration/reviews.test.ts` (30) and `reviews-migration.test.ts`. The migration test builds
    a database at the schema just before v3, plants old rows and runs the SQL.
  - **UI, the minimum for R1:** the popup sends the new outcome, and stars are now optional. The comment box
    becomes "What happened?" for No-show and Problem. The full popup is R2.
  - **Checks:** tsc and eslint clean; 480 vitest tests pass. Playwright: 51 of 52 on a warm run. The failure is
    `flows.spec` "school: keyboard-only booking", which needs an open school slot in the current week, so it
    fails on weekends. It isn't related to reviews.
  - **Checked in a browser** with seeded users: a comment with a phone number shows "[removed]" on the session
    panel. The staff Reports tab shows the original and the hide actions. Trust & Safety doesn't see it.
  - **Not done yet:** the reply and "Accepted" aren't shown on the session panel yet (R2), and the tutor has no
    UI to accept or reply (R3). There are no server actions for edit, delete, accept, reply or report yet; they
    come with their UI in R2 and R3.
  - **Next: R2.**
- 2026-12-13: **R2 done (not committed).**
  - **The popup** (`review-button.tsx`) has the outcome, then, only with "It happened":
    - the stars, as a radiogroup with roving focus (arrows, Home and End), labels like "4 stars: Great", the word
      for the level, and Clear or clicking the chosen star again;
    - the tags, as `aria-pressed` toggles;
    - the comment, up to 500, with a live counter;
    - the privacy note with the real label, which comes from the session panel's `reviewerLabel`.
  - **The button label** is "Confirm & post review", "Confirm without a review" or "Submit report".
  - **Phones (3b):** under 640px, `.dialog-sheet` makes it a bottom sheet with 52px stars, "Post review" and
    "Skip, just confirm".
  - **The session panel's "Your review":** stars or "Comment only", tags, the comment, "✓ Accepted by", the
    reply, and "Edit review" for 7 days (`EditReviewButton`, with Delete). The server actions are
    `editReviewAction` and `deleteReviewAction`.
  - **Editing** the shown (redacted) comment unchanged keeps the moderators' original. A comment a moderator hid
    still opens in the learner's edit form.
  - **The "How did it go?" email** now has a line about the optional review (Q4).
  - **Tests:** `tests/e2e/review-popup.spec.ts`, desktop and 375px, with axe. The e2e confirm helpers now use
    the new labels. The differences from the prototype are in QA.md › Reviews.
  - **Next: R3.**
- 2026-12-13: **R3 done (not committed). Ratings and reviews are built.**
  - **The profile's "Ratings & reviews"** (`ratings-reviews.tsx`, anchor `#reviews`):
    - the average and the 5★–1★ bars, from 3 ratings;
    - "{n} ratings · {m} comments";
    - cards newest first, 3 at a time, then "Show all {n} reviews" (paged with `moreReviewsAction`) and
      "Show fewer";
    - "Report review", "Your review · {age}", "✓ Accepted by" and the reply;
    - the empty state and the footer note.
  - **`profilePageData`** returns `reviews: { stats, list, nextCursor }`. The booking gates (`tutorProfile`,
    `independentProfile`) no longer load reviews.
  - **Cards and Match me:** `ratingText()` shows "★ 4.8 (13)", "New · 2 ratings" or "New · no ratings yet".
    `ratedReason()` gives "Rated 4.8 by 13 students", from 3 ratings.
  - **Dashboards, both paths:**
    - `ProfileLinks` has the "★ 4.9 · 12 ratings" button.
    - `TutorReviews` / `ReviewRespond` list the newest reviews with Accept, Reply (edit, delete) and Report.
    - The actions are in `src/app/(app)/review-actions.ts`.
  - **The parent's page:** `checkoutView({ payToken })` includes the child's review, and `/pay/<token>` shows it.
  - **Seed:** the prototype's spreads. Maya has 11×5★ and 1×4★, plus a comment-only and a tags-only review.
    Dev, Lena, Priya, Arun, Rosa and Theo match the prototype's `dist`, with history months back.
  - **Tests:** `tests/e2e/reviews.spec.ts` (8 flows), `tests/unit/review.test.ts`, and the parent's page in
    `reviews.test.ts`. The differences from the prototype are in QA.md › Reviews.
  - **Checks:** tsc and eslint clean; 488 vitest tests pass. Playwright: everything passes except
    `flows.spec` "school: keyboard-only booking", which fails on weekends (no open school slot this week).
  - **Before production:** the migration `20261213200000_reviews_v3` runs on deploy. It redacts existing comments
    and opens reports for them, so expect a few automatic reports in the staff and Trust & Safety queues.
