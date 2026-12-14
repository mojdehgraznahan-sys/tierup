# QA: the app compared with the prototype

How the signed-in app differs from `design_handoff_tierup/2026-11-30/TierUp Prototype.html` (the source of truth for UI
and copy), and why. The public site has its own record in `QA-site.md`.

Compared on 2026-12-01 (milestone M7) at 1280px and 375px. Both sides used the demo data: the prototype through its
Path and Role switches, the app through the demo seed. To redo the app side, run
`SCREENS_DIR=<folder> npx playwright test tests/e2e/screens.spec.ts --project=paid`, which takes the same screenshots.

## What the tests check on every run

`npm run test:e2e` (38+ checks, against its own demo-seeded database `tierup_e2e`):

- **Accessibility:** axe (WCAG 2.1 A/AA) finds no problems on every signed-in page, for a school learner, an independent
  learner, a tutor on each path, school staff and Trust & Safety, at 375px and 1280px, plus onboarding.
- **Phones:** at 375px no page scrolls sideways.
- **The four sign-ups**, by learners and tutors on both paths. The independent tutor sign-up also runs at 375px, with the
  profile as three short screens.
- **A school booking made with the keyboard only**, then the learner confirms and the teacher approves the hours.
- **A library booking** paid by the parent, then check-in from two browsers, which the parent's page shows.
- **An online booking** that gets its Meet after payment, then a no-show report that Trust & Safety refunds.
- **Trust & Safety verifying an ID**, after which the tutor is listed.

## Screens compared

| Screen | Matches | Fixed in M7 |
|---|---|---|
| Learner Home (school) | Upcoming sessions with "At school" and Check in; open requests; "+ Get help" | — |
| Learner Home (independent) | Upcoming sessions with Online/Library, "paid $X", Join Meet or Check in | Heading now "Independent tutors near you and online" |
| Tutor dashboard (school) | Service hours card, completed sessions with checkboxes, upcoming sessions, requests | Kicker "Tutor dashboard · School path"; View/Edit profile are buttons beside the greeting; "Your upcoming sessions at school"; completed sessions show the space; "Check to send hours to your teacher" |
| Tutor dashboard (independent) | Earnings, Today with Join Meet or Check in, rate · Edit, requests with prices | Kicker "Tutor dashboard · Independent"; View/Edit profile buttons |
| Sessions (both paths) | Thread list, chat with the per-path notice, panel with format tag, "Paid $X", Meet box or place box with check-in | — |
| Booking (school, 1o on phones) | Grid of school-hours slots; "Where at school"; the in-person note; "Confirm booking" | — |
| Booking (independent, 2h) | 30/60 min; How you'll meet (Online/Library, the one the tutor lacks is disabled); Which library | On phones, three days of times first, then "Show more days" |
| Booked (three cases) | "Meet at {space} · {school}"; "Meet at {library}" with Directions and Receipt; "One-time Google Meet created" | — |
| Onboarding (all four, 1af on phones) | Step lists per role and path, profile builder with a live card preview | The profile step is three short screens on phones |
| Staff (Moderation) | Approvals with Profile, Service hours, Reports, Session log with spaces and check-ins | — |
| Trust & Safety | Refund reviews, Reports (with Hide profile), ID checks, Sessions with library or Meet | — |

## Differences on purpose

**Decisions about the product**

- **No photos or intro videos** (decided 2026-11-30, to avoid liability for user uploads). Cards and profiles use
  initials, coloured by path. Wireframe 1af's first phone screen (the photo) is "Your name" instead.
- **No PayPal.** The app takes payment with Stripe's Payment Element (card, Google Pay, Apple Pay), labelled "Pay with ·
  secured by Stripe", and pays out to a bank account or debit card. (The volunteer handoff's prototype drops PayPal too.)
- **No "Connect Google" in onboarding.** TierUp's Workspace account hosts every Meet. A tutor's Google account is only
  optional calendar sync, so Trust & Safety's ID checks show Google as "Optional".
- **School sessions are in person only.** Online school sessions, transcripts and AI summaries stay in the code behind
  `SCHOOL_ONLINE` (off).
- **Pauses are per path** (decided 2026-12-01). A school staff pause and a Trust & Safety pause each hide and cancel only
  on their own path.

**Layout and flow**

- **Independent booking takes two steps:** pick a time, then pay on a checkout page. The slot is held while the learner
  pays, and under 18 the parent pays from an emailed link. The prototype pays in the booking panel.
- **Home shows the full shared tutor card** (name, headline, subjects, tags, rating), not the prototype's small
  one-line cards. The same card is on Browse, Home and the profile preview (M3).
- **"Confirm it happened & review"** is the panel's primary button, right under the session details. The prototype has
  it as a secondary button at the bottom of the panel.
- **Requests** show "In person · expires in 48h" where the prototype shows a proposed time ("Wed lunch · Library").
  Requests don't carry a time; the time is agreed in chat or at booking.
- **"How did it go?"** cards on Home and the dashboards (wrapping up finished sessions) don't appear in the prototype.
- **Service hours "Export log"** offers PDF and CSV.
- **Teacher's hours queue:** a "Backed by" column ("Learner confirmed" / "Both checked in"), from rule 8.

**Onboarding (from M2)**

- **An "About you" step on the independent path** (name, date of birth, city), because the age rules need them.
- **"My parent approves each payment"** is a statement, not a checkbox, because it's always true.
- **Learners' preferred libraries** share the tutor-library table.

**Additions the prototype doesn't show**

- **A "Check in now" email** when check-in opens, and a nudge to the other side if only one checks in (flagged as a
  possible no-show).
- **"Show more days"** on the independent booking times.
- **A test-mode payment button** when there's no Stripe key. It never appears in production.

## Not compared, or still open

- **Settings** has no section yet for changing Where & when (how you meet, libraries) or your school spaces after
  sign-up (NEXT-STEPS.md › Smaller leftovers).
- **Privacy and Terms pages** wait for approval of the draft.
- **Phone screens** were checked for sideways scrolling and axe on every page, and looked at by eye for the booking pages,
  sessions, dashboards and onboarding. Staff and Trust & Safety tables scroll inside their own box on phones, which
  isn't a wireframe layout.

## Paid or volunteer (volunteer handoff, 2026-12-01)

Compared with the volunteer handoff (`design_handoff_tierup/volunteer/`, removed 2026-12-02 when the offerings handoff replaced it; it is in git history).

**Checked by the tests** (`tests/e2e/volunteer.spec.ts`): a volunteer signs up, is listed with no Stripe, is booked
with no payment, the session is confirmed and the hours are in the PDF with a verify code that checks out; a paid
tutor is hidden until Stripe is ready, then booked and paid; switching paid → volunteer keeps the paid booking's price
and makes the next one free; switching to paid without Stripe keeps the tutor listed as a volunteer; a volunteer
no-show adds no hours and Trust & Safety closes it.

**Differences on purpose**

- **Stripe in onboarding step 6.** The prototype's "Set up payouts with Stripe" button sits inside the step. The app
  shows the status line there and runs Stripe onboarding right after Finish (PLAN-volunteer.md Q9), because a Stripe account needs
  the tutor's account and profile, which only exist once they finish.
- **"ID-verified" and "Volunteer" are two tags** on the shared tutor card, as on the public site's Rosa card. The
  in-app prototype joins them into one "ID-verified · Volunteer" tag; the profile page keeps the joined tag.
- **The volunteer booking panel confirms first.** Picking a time shows the "Free…" note and "Confirm booking"; nothing
  is booked until that click (paid bookings go to checkout as before).
- **Price filter.** The prototype's "Max price" select becomes a "Free (volunteers) only" checkbox next to the existing
  min/max fields.
- **The dashboard's free tags follow each booking**, not the current mode: a paid session booked before a switch to
  volunteer still shows its price.
- **Not in the e2e run:** the Stripe onboarding page itself and the payout transfer (the payments fake lives inside the
  server). They're covered by the integration tests and the Stripe test-mode checklist.

**Additions**

- **One free session at a time** per learner (decided 2026-12-01), with the message in place of the times.
- **`/verify/<code>`** for the volunteer log, and Trust & Safety's "Count the hours / No hours" decision for volunteer
  no-shows and problems, with the learner's late cancellations and no-shows shown alongside.


## Offerings: volunteer, paid directly, paid with Stripe (handoff 2026-12-02)

Compared with `design_handoff_tierup/offerings/TierUp Prototype.html` and the public HTML in that folder. This
replaces the "Paid or volunteer" section above where they differ.

**Checked by the tests** (`tests/e2e/offerings.spec.ts`, the six flows from PROMPTS.md prompt 6, and
`tests/integration/offerings.test.ts` for every §8 rule).

**Differences on purpose**

- **Payment instructions are entered on the parent's consent page**, not in the tutor's wizard. Parents have no
  TierUp login; they act from their emailed links (decided 2026-12-02, Q3). 18+ tutors enter their own on the
  dashboard.
- **Stripe setup runs after Finish** (or from the dashboard), not inside step 6, because Stripe needs the tutor's
  account to exist. Step 6 shows the status line.
- **A learner's parent sees the instructions on their pay link and in email**, after acknowledging and paying the $1
  fee. An 18+ learner sees them on their own booked page. A minor never does.
- **Direct and Stripe bookings take two steps**: pick a time, then pay on the checkout (or the parent's pay) page.
  Free bookings confirm in the panel. The prototype pays inside the panel.
- **Google stays optional for listing online tutors** (your decision of 2026-11-27 and 2026-11-30; the spec asks
  for it).
- **`stripeStatus` is derived** from the Stripe fields, not stored, so it can't drift.
- **Tutors with nothing bookable** (paid only, Stripe pending, no instructions) are listed but left out of browse,
  and their profile says "Not taking bookings yet".
- **The one-free-session cap** (1 per learner) from the volunteer build stays.

**Not in the e2e run**: the Stripe onboarding page itself and the payout transfer (the payments fake lives inside
the server). They're covered by the integration tests and the Stripe test-mode checklist.

## Reviews (handoff v3, Part B, 2026-12-13)

**The popup (R2)** was compared with the prototype's Sessions › "Confirm it happened & review" and wireframes 3a/3b,
at 1280px and 375px. `tests/e2e/review-popup.spec.ts` checks it, including axe with the popup open.

**Differences on purpose:**
- **Comments with contact details:** the prototype holds the whole comment back. We remove the details and post
  the rest (decision Q9).
  - The privacy note reads "Phone numbers, emails, links and social handles are removed from comments."
  - The toast reads "We removed contact details from your comment."
- **The reviewer label:** the prototype hard-codes "10th grader · … · Oct". We show the learner's real grade
  and the current month ("College student" when there's no grade).
- **Phone sheet (3b):**
  - "Post review" is disabled until a star, a tag or a comment is filled in. "Skip, just confirm" confirms
    without a review.
  - There's also a Cancel, which the wireframe doesn't draw.
  - With No-show or Problem, the sheet shows "Submit report".
- **No-show and Problem** keep an optional "What happened?" box. It goes to staff or Trust & Safety only,
  never to the profile.
- **"Edit review"** on the session panel for 7 days (decision Q2) reopens the same fields, plus "Delete review".
  The prototype has no edit.
- **The session panel's "Your review"** shows the outcome, then the stars or "Comment only", the tags and the
  comment as posted. It also shows "✓ Accepted by {Tutor}" and the tutor's reply (decision Q1); neither is in the
  prototype.
- **Unfilled stars** are outlined in neutral-600 rather than the prototype's accent outline, for 3:1 contrast.

**Showing reviews (R3)** was compared with the prototype's profile "Ratings & reviews" (Maya R.), the tutor
dashboard and wireframes 3c/3d, at 1280px and 375px. `tests/e2e/reviews.spec.ts` runs the eight flows.

**Differences on purpose:**
- **The average shows from 3 ratings** (decision Q3). Before that, the profile shows "—" with
  "The average shows once {Tutor} has 3 ratings", and no breakdown bars. Cards show "New · 2 ratings", and
  Match me leaves out "Rated …".
- **"Your review · just now"** uses the real age ("Your review · 2d ago"), shown on the learner's own review
  whenever they look.
- **"Report review"** asks for confirmation, then shows "Reported" in its place. The prototype only flashes a
  toast.
- **"✓ Accepted by {Tutor}" and "Reply from {Tutor}"** show under the review (decision Q1); they're not in the
  prototype.
- **The tutor dashboard:**
  - "★ 4.9 · 12 ratings" is a quiet button that opens the profile at `#reviews`.
  - A "Reviews" card lists the 3 newest, with Accept, Reply / Edit reply / Delete reply, and Report review. The
    prototype has only the button.
- **The parent's `/pay/<token>` page** shows their child's review of that session (decision Q5).
- **The footer note** says contact details are removed, rather than held (decision Q9).
