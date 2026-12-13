# Feature spec: learner ratings and reviews

**In one line:** after a confirmed session, the learner can rate the tutor with **1–5 stars** and leave a **comment**. **Both are optional**, and so are the quick tags. Reviews show on the tutor's **public profile** with the average, a star breakdown and the review cards. It works the same on the school path and the independent path.

## Reference files
| File | Where to look |
|---|---|
| `TierUp Prototype.html` | As Student, go to **Sessions** and click "Confirm it happened & review". Try stars only, a comment only, both, and nothing. Then open the tutor's profile (Find help → Maya R.) and scroll to **Ratings & reviews**. Your review is at the top and the average has changed. Try a comment with a phone number: it's held back. Mark a session No-show: there are no review fields. |
| `TierUp Wireframes.html` | **Round 3, "Ratings & reviews"**: 3a (the desktop popup), 3b (the mobile bottom sheet), 3c (the profile section), 3d (ratings on browse cards, the tutor dashboard and the empty state). |

## 1. Leaving a review
- **Entry point:** the existing "Confirm it happened & review" popup on a session. It's shown once per session, only to the learner, only after the session's scheduled end.
- Popup content, in order:
  1. **"Did the session happen?"**: It happened / No-show / Problem. Unchanged.
  2. Only when **It happened** is selected:
     - **"Rate {Tutor} (optional)"**: 5 star buttons with a word for each level (1 Poor, 2 Fair, 3 Good, 4 Great, 5 Excellent). Clicking the selected star again, or "Clear", removes the rating.
     - **"Quick tags (optional)"**: Explained clearly · Patient · On time · Prepared. These are toggle buttons with `aria-pressed`.
     - **"Comment (optional)"**: a textarea with a 500-character limit and a live counter.
     - A privacy note: shown on the profile as "{grade}er · {subject} · {month}", never the learner's name. Comments with contact details are held back.
  3. The existing note for each path (hours sign-off, payment release, volunteer log, direct payment).
- **The button label changes with what's filled in:**
  - Any of stars, comment or tags filled in: **"Confirm & post review"**.
  - Nothing filled in: **"Confirm without a review"**. It still confirms the session.
  - No-show / Problem: **"Submit report"**. The review fields are hidden, and nothing is posted to the profile.
- **Mobile (3b):** a bottom sheet with large star targets, a comment box, "Post review", and "Skip, just confirm".

## 2. Rules
1. **One review per session**, by the learner on that session, and only when the session is confirmed as happened.
2. **Stars, tags and comment are each optional.** A review exists if at least one is given.
3. **The average uses star ratings only.** Comment-only and tags-only reviews appear on the profile but don't change the score or the rating count.
4. **Anonymity:** reviewers are shown by grade, subject and month, never by name. Store the learner id for moderation; don't expose it.
5. **Contact-detail filter on comments:** phone numbers, emails, @handles, or words like "venmo", "zelle", "cash app", "snap", "insta", "whatsapp", "text me", "dm me".
   - A match **holds the comment** for moderation. The stars and tags still post.
   - The learner sees: "Your comment was held back because it looked like contact details."
6. **Edits:** the learner can edit or delete their review for 7 days. (This isn't in the prototype; confirm it, see §6.)
7. **Reporting:** "Report review" on every card. It goes to school staff (school path) or Trust & Safety (independent path), who can hide the comment, hide the whole review, or restore it.
8. Tutors **can't** delete reviews. They can report them.

## 3. Profile display ("Ratings & reviews")
- **Summary:**
  - The average to one decimal place (for example "4.8"), with 5 stars filled to the rounded value.
  - "{n} ratings · {m} comments".
  - "—" and "No ratings yet" when there aren't any.
- **Breakdown:** a bar for each of 5★ to 1★, showing the count and the bar width as a percentage of ratings.
- **Cards**, newest first, 3 shown, then "Show all {n} reviews" / "Show fewer". Each card shows:
  - The stars (with `role="img"` and `aria-label="{n} out of 5 stars"`), or "Comment only".
  - The reviewer label on the right.
  - The comment in quotes, if there is one, and the tags as neutral chips.
  - "Report review".
  - For the learner's own new review: "Your review · just now".
- **Empty state:** "No reviews yet. Reviews appear after confirmed sessions."
- A footer note explains how reviews work.
- **Elsewhere:**
  - Browse and match cards: "★ 4.8 (13)", or "New · no ratings yet".
  - Match reasons: "Rated 4.8 by 13 students".
  - The tutor's own dashboard: a "★ 4.8 · 13 ratings" button that opens their public profile.

## 4. Data model
```
Review   id, sessionId UNIQUE, tutorProfileId, learnerId,
         stars SMALLINT NULL CHECK (stars BETWEEN 1 AND 5),
         comment TEXT NULL (≤500), commentStatus enum('visible','held','hidden') default 'visible',
         tags TEXT[] (subset of the fixed tag list),
         status enum('visible','hidden') default 'visible',
         reviewerLabel TEXT  (e.g. "10th grader · Algebra II · Oct", fixed when posted)
         createdAt, updatedAt, editableUntil
         CHECK (stars IS NOT NULL OR comment IS NOT NULL OR cardinality(tags) > 0)
ReviewReport  id, reviewId, reporterId, reason, createdAt, resolvedBy, resolution
TutorRatingStats (view or cached columns on the tutor profile)
         ratingCount, ratingSum, count5, count4, count3, count2, count1, commentCount
```
Recalculate the stats in the same transaction as any review create, edit, hide or delete.

## 5. Server rules
1. `POST /sessions/:id/review` succeeds only if the caller is the session's learner, the session's outcome is "happened", and there's no review yet.
2. Validate: stars is 1–5 or null; comment is 500 characters or fewer after trimming; tags come from the fixed list; at least one of the three is present.
3. Run the contact filter on the server. If it matches, set `commentStatus='held'` and create a moderation item.
4. Public profile queries return only `status='visible'` reviews, with comment text only when `commentStatus='visible'`. They never return learner ids.
5. Data isolation stays: school staff moderate school-path reviews, and Trust & Safety moderates independent ones.

## 6. Open questions
1. Should tutors be able to post one public reply per review (see the wireframes' "Try next")?
2. Should learners be able to edit or delete their review, and for how long (7 days suggested)?
3. Should a tutor need a minimum number of ratings (for example 3) before the average is shown?
4. Should we send a review reminder (for example 2 hours after the session) if the learner hasn't confirmed?
5. Should parents be able to see the reviews their child wrote?
