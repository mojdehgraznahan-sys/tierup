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
- **No PayPal.** The prototype's "Pay with" list and payout options include PayPal. The app takes payment with Stripe's
  Payment Element (card, Google Pay, Apple Pay) and pays out to a bank account or debit card.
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
