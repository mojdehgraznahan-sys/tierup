# Prompts for Claude Code: learner ratings and reviews (Part B)

Run these after Part A (`PROMPTS_OFFERINGS.md`), or on their own if Part A is already built. Paste them into Claude Code one at a time from the repo root. Prompt 1 only plans.

---

## Prompt 1: Read and plan (no code yet)

```
We're adding learner ratings and reviews to TierUp. After a confirmed session, a learner can rate the tutor with 1–5 stars and leave a comment. Stars, comment and quick tags are each optional. Reviews show on the tutor's public profile with the average, a star breakdown and review cards. It works the same on both paths.

Read:
1. design_handoff_tierup/v3/SPEC_REVIEWS.md (the source of truth)
2. Open design_handoff_tierup/v3/TierUp Prototype.html in a browser. As Student, go to Sessions and use "Confirm it happened & review": try stars only, a comment only, both, nothing, a comment with a phone number, and a No-show. Then open Maya R.'s profile and look at "Ratings & reviews".
3. design_handoff_tierup/v3/TierUp Wireframes.html, round 3 (3a–3d).
4. The current code for session confirmation (the review modal), the tutor profile page, the TutorCard component, Match me, the tutor dashboard, moderation (school staff and Trust & Safety) and the existing chat contact filter.

Write PLAN.md with:
- The Review, ReviewReport and rating-stats schema (SPEC_REVIEWS.md §4), and how the stats stay consistent.
- The API endpoints and their checks (§5).
- How to reuse the existing chat contact filter for review comments.
- The UI changes, component by component, grouped into milestones that match prompts 2–4.
- Tests for each rule in §2 and §5.
- The open questions in §6, plus your own.

Don't write application code yet. Stop and wait for my review.
```

---

## Prompt 2: Data model, API and moderation

```
Implement milestone 1 from the approved PLAN.md.

- Migration:
  - Review, with the CHECK that at least one of stars, comment or tags is present, and stars between 1 and 5.
  - ReviewReport.
  - Rating stats (count, sum, per-star counts, comment count).
  - Backfill the stats from any existing ratings.
- Endpoints:
  - POST /sessions/:id/review: learner only, outcome "happened", one per session. Validate per SPEC_REVIEWS.md §5. Run the contact filter: a match holds the comment, and the stars and tags still post.
  - GET /tutors/:id/reviews?cursor=: visible reviews only, newest first. Return reviewerLabel, never learner ids.
  - POST /reviews/:id/report.
  - Moderation actions for school staff (school path) and Trust & Safety (independent path): hide comment, hide review, restore.
- The stats update in the same transaction as every write.
- Store reviewerLabel when the review is posted: "{grade}er · {subject} · {Mon}".
- Tests: every rule in §2 and §5, including stats math and data isolation.
```

---

## Prompt 3: Review popup (desktop and mobile)

```
Implement milestone 2: leaving a review (SPEC_REVIEWS.md §1, prototype Sessions popup, wireframes 3a and 3b).

- In the existing "Confirm it happened & review" popup, show the review fields only when "It happened" is selected:
  - "Rate {Tutor} (optional)": 5 star buttons in a radiogroup, each with an aria-label ("4 stars: Great"). The word for the selected level sits next to them. Clicking the selected star again, or "Clear", removes the rating.
  - "Quick tags (optional)": toggle buttons with aria-pressed.
  - "Comment (optional)": a textarea, 500 characters maximum, with a live counter.
  - The privacy note, with the actual reviewer label.
- The button label is "Confirm & post review", "Confirm without a review" or "Submit report", per §1. Submitting confirms the session exactly as today, then posts the review if any field is filled in.
- After submitting, the toast adds "Your review is on {Tutor}'s profile." and, if the comment was held, "Your comment was held back because it looked like contact details."
- Mobile: a bottom sheet with large star targets, a comment box, "Post review", and "Skip, just confirm".
- Keyboard: arrow keys move between stars, and every control shows a visible focus ring.
```

---

## Prompt 4: Profile display, cards and dashboard

```
Implement milestone 3: showing reviews (SPEC_REVIEWS.md §3, prototype profile, wireframes 3c and 3d).

- Tutor profile, a "Ratings & reviews" section:
  - Summary: the average to one decimal place, 5 stars filled to the rounded average with role="img" and an aria-label, and "{n} ratings · {m} comments".
  - A 5★ to 1★ breakdown with counts and percentage bars.
  - Review cards, newest first: stars or "Comment only", the reviewer label, the comment, tag chips, "Report review", and "Your review · just now" on the viewer's own new review.
  - 3 shown, then "Show all {n} reviews" (paged from the API).
  - The empty state and the footer note.
- TutorCard and Match me: "★ 4.8 (13)", or "New · no ratings yet"; the reason "Rated 4.8 by 13 students".
- Tutor dashboard: a "★ 4.8 · 13 ratings" button that opens the public profile at the reviews.
- End-to-end tests (Playwright):
  1. Stars only: the average and count update, and the card shows stars with no comment.
  2. Comment only: the card shows "Comment only", and the average doesn't change.
  3. Nothing: the session is confirmed, and no review is created.
  4. A comment with a phone number: the comment is held, and the stars post.
  5. No-show: no review fields, and nothing posted.
  6. A second review attempt on the same session is refused.
  7. Report review, then a moderator hides it: it disappears from the profile and the stats update.
- Visual QA: compare the popup, the profile section and the cards with the prototype at 375px and 1280px. Write any differences in QA.md, then fix them or explain why each one is intentional.
```
