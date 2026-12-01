# TierUp: prompts for Claude Code

These prompts take Claude Code from a plan to a working build of the **two paths** (School and Independent) and the **tutor profile step**. Run them in order from the repo root, one at a time. Wait for each to finish and review the result before you paste the next.

**Setup:** copy this whole folder into the repo, for example as `design_handoff_tierup/v2/`. If the folder of the first handoff (README, SCREENS, BACKEND, USER_JOURNEYS) is in the repo too, keep it. `SPEC.md` overrides it wherever they conflict.

---

## Prompt 1: Read and plan (no code yet)

```
You're working on TierUp, a peer-tutoring web app for high schoolers in the DMV. The design has changed. There are now two paths and a new tutor profile step.

Read these first, in this order:
1. design_handoff_tierup/v2/SPEC.md (the source of truth for this change)
2. design_handoff_tierup/v2/TierUp Prototype.html. Open it in a browser and click through both paths with the header's Path switch (School / Independent) and Role switch (Student / Tutor / Staff). Go through onboarding four times, once for each role × path, and include the "Your profile" step.
3. design_handoff_tierup/v2/TierUp Wireframes.html: mobile layouts and alternatives. Round 1 (1a–1ag) is the school path, 1ae–1ag are the profile builder, and round 2 (2a–2m) is the independent path.
4. Any earlier handoff docs in design_handoff_tierup/, for context. SPEC.md wins where they disagree.

Then look at the current codebase. If TierUp already exists, plan a migration. If the repo is empty, plan a fresh build. Default stack in that case: Next.js App Router + TypeScript + Tailwind + Postgres/Prisma + NextAuth (Google) + Stripe Connect Express + Stripe Identity + Google Calendar API for Meet + Resend for email.

Write PLAN.md with:
- A summary of what changes, in your own words, organized by path.
- Schema changes as a Prisma diff (new models, changed fields, the migration and backfill). Existing users and sessions become path = "school". Any existing online school sessions need a decision, so list them as a question.
- How the "active path" works end to end: session or cookie, the server-side scoping helper, and how every query gets filtered.
- The rules in SPEC.md §8, each mapped to the exact place it will be enforced (service function or middleware), plus the test that proves it.
- Third-party setup: Stripe Connect, Stripe Identity, Google OAuth scopes, Meet creation, webhooks, plus the env vars.
- A milestone list matching prompts 2–8 below, with what's demoable at the end of each.
- Risks, and every open question from SPEC.md §9 plus your own. Ask them; don't guess.

Don't write application code yet. Stop and wait for my review of PLAN.md.
```

---

## Prompt 2: Paths, data model and scoping

```
Implement milestone 1 from PLAN.md (as I approved it, with my answers to your questions).

- Prisma migration and backfill:
  - PathProfile, TutorProfile, PublicPlace, TutorPlace, IndependentTutor, TutorSubjectRate, Payout.
  - The new Session fields, and a nullable User.schoolId.
  - The trust_safety role.
- Seed data:
  - The DMV schools with approved spaces (Library, Learning commons, Room 204 (Math), Room 112 (Science)).
  - 5 DMV public libraries (Arlington Central, Bethesda, Silver Spring, MLK Jr. Memorial (DC), Fairfax Regional).
  - Demo users matching the prototype: Alex (learner); school tutors Maya, Dev, Lena and Priya; independent tutors Arun, Rosa, Theo and Sam. Maya also has an independent tutor profile.
- Active path:
  - Stored per user session, switchable from the header.
  - A server helper, requirePathScope(), that every data-access function uses. Add the header Path switch and the path banner exactly as in the prototype: gold for school, pink for independent.
- Data isolation: school staff can only read school-path data for their school. trust_safety can only read independent-path data.
- Tests: isolation tests for every repository function you touched.
```

---

## Prompt 3: Onboarding with the path step and the tutor profile builder

```
Implement milestone 2: onboarding.

- Build a step engine. The steps come from (role, path) exactly as in SPEC.md §2, and the stepper labels must match the prototype.
- Path step: two radio cards, with copy that changes by role (copy it from the prototype).
- School step: the existing DMV dropdown, and the "not listed" waitlist with a hint toward the independent path.
- NEW "Your profile" step for tutors on both paths (SPEC.md §3, prototype, wireframes 1ae and 2m):
  - Photo upload with crop to a square, stored in object storage.
  - Display name; grade · school (read-only school) or city/area.
  - Headline (≤70), About (40–600), "How you teach" chips, and an optional 30-second intro video upload.
  - A live preview card that reuses the real browse-card component. Badge: "Teacher approval pending" or "ID check pending"; rate shown on the independent path.
  - Validation, plus server-side checks that reject phone numbers, emails and social handles in profile text.
  - Save as you go (drafts persist). The button reads "Save profile & continue".
- Availability (school): times plus the preferred school space, and the in-person-only note.
- Where & when (independent): Online / In person / Both; "Connect Google" for tutors (OAuth, calendar.events scope, tokens encrypted); library multi-select from PublicPlace; usual times.
- Rate & payout (independent tutors): rate input with a live fee breakdown; payout method via Stripe Connect Express onboarding (bank or debit); PayPal behind a feature flag until it's decided; payout schedule.
- Consent: copy by role and path, plus the "parent approves each payment" checkbox for independent learners.
- On finish:
  - School tutor: create pending TutorSubject approvals and email the teachers.
  - Independent tutor: start the Stripe Identity session.
  - Everyone: create the ParentConsent and send the email.
- Mobile: follow 1af (the profile in three short screens) and 2b/2f.
- Tests: the step lists for all four combinations, profile validation and the contact-info filter.
```

---

## Prompt 4: Profiles, browse, match and requests

```
Implement milestone 3.

- Public tutor profile page, per SPEC.md §3: headline, About, How I teach, Subjects (with rates on the independent path), Where we'll meet, reviews, and a booking box that changes by path. "View my profile" and "Edit profile" on the tutor dashboard; Edit reopens the same builder component.
- Optional: the profile-strength meter (wireframe 1ag) on the tutor dashboard.
- Browse, separately per path:
  - School filters: subject, Lunch / After school.
  - Independent filters: subject, Online / Library, max price.
  - The card component shows the badge, price, format and headline, as in the prototype.
- Discoverability: implement SPEC.md §8 rules 2 and 4 as one function per path. Use it in Browse, Match and request fan-out.
- Match me: the scoring and reasons per path, as in the prototype.
- Post a request:
  - The fan-out is scoped to the path.
  - The independent path adds the Online / Library / Either choice.
  - Responses show the rate.
  - Keep the 48h expiry.
- Staff approval queue: add the Profile column. A teacher can open the profile before approving.
```

---

## Prompt 5: Booking, payment, Meet and check-in

```
Implement milestone 4.

- School booking:
  - The grid uses school hours only, and only times when both students are free.
  - The location select lists the tutor's approved school spaces.
  - 45 min, free. Notify the parent.
  - Enforce SPEC.md §8 rule 1 on the server.
- Independent booking:
  - The grid uses afternoons and evenings.
  - 30 or 60 min. Online or Library; disable whatever the tutor doesn't offer.
  - Library select from the tutor's PublicPlaces. Price breakdown, and the Stripe Payment Element (card, Google Pay, PayPal).
  - Under 18: create the payment pending parent approval, email the parent an approve link, and release the slot after 12h with no approval.
  - Store the rate and all fee amounts on the Session.
- Google Meet: create it only after payment succeeds (webhook), on the tutor's calendar, with conferenceData.createRequest and requestId = sessionId. The Join button is active from start−10m until the end. A reschedule creates a new Meet. Retry 3× on failure, then refund and notify both users.
- Confirmation pages for the three cases: school space, library, online. Match the prototype.
- Check-in for in-person sessions on both paths:
  - "I'm here: check in", open from 15 min before start.
  - Both check-in times stored. Parent visibility on the independent path.
  - A no-show nudge 15 min after start if only one side has checked in.
- Cancellation and refund rules from SPEC.md §8 rule 7.
- Tests: rules 1, 3, 5, 6 and 7, plus the payment webhook's idempotency.
```

---

## Prompt 6: Sessions, confirmation, hours and payouts

```
Implement milestone 5.

- Sessions page:
  - The thread list is scoped to the active path. The chat notice changes by path.
  - Details panel: Meet box, or location + check-in, plus a "Paid $X" tag on the independent path.
  - Pre-booking chats keep working; booking turns the thread into the session.
- The "Confirm it happened & review" modal: It happened / No-show / Problem, then stars, tags and a comment.
  - School: confirmation sends the hours to the teacher (SPEC.md §8 rule 8).
  - Independent: confirmation releases the payment. The 48h auto-confirm job. No-show or Problem holds the payout and opens a Trust & Safety case.
- Tutor dashboard, school: hours card, log-hours checkboxes, upcoming sessions with Check in, and requests.
- Tutor dashboard, independent: earnings, held amount, next payout and its destination, "Rate · Edit" (opens the rate step), completed sessions with Paid out / Held, and upcoming sessions with Join Meet or Check in.
- Payout job: runs on each tutor's schedule through Stripe. Handle payout.paid and payout.failed.
```

---

## Prompt 7: Staff and Trust & Safety

```
Implement milestone 6.

- School staff (scoped to one school):
  - Tutor approvals with the Profile column.
  - Service hours, including "Approve all confirmed".
  - Reports.
  - Session log, with the school space and check-in columns. No Meet column.
- Trust & Safety (platform-wide, independent only):
  - ID checks: tutor, area, rate, payout set, Google connected, status; Verify / Reject. Show "Verified · listed" or "Verified · hidden until setup done".
  - Reports, with Dismiss / Warn / Pause / Refund learner.
  - Session log, with the Meet link or library, and payment status.
- Pausing a tutor hides them, cancels their future sessions (with refunds on the independent path) and notifies everyone affected.
- Automatic flags: phone numbers, emails, social handles and "pay me directly" phrases in chats and profiles create a report.
```

---

## Prompt 8: Notifications, mobile, accessibility and final QA

```
Implement milestone 7, then review everything against the design.

- Notifications, per path:
  - Booking, with a Meet link or location.
  - Reminders: 1h before, plus "check in now" for in-person sessions.
  - A confirm-the-session nudge.
  - Hours approved or rejected (school).
  - Receipts, payment approvals, payouts and refunds (independent).
  - ID and Google connection problems.
  - Parent emails.
- Mobile: use the wireframes for the mobile layouts (1c, 1f, 1i, 1k, 1o, 1r, 1u, 1x, 1af, 2b, 2f, 2i, 2l). Everything else must collapse cleanly at 375px.
- Accessibility:
  - Real labels on every radio card and chip.
  - Focus states.
  - 4.5:1 contrast. Check the gold and pink tags, and darken them if needed.
  - Keyboard-only booking.
- End-to-end tests (Playwright) for:
  - The four onboarding combinations, including the profile step.
  - Booking at school.
  - An independent booking at a library and one online.
  - The no-show / refund path.
  - Teacher hour sign-off.
  - T&S ID verification.
- Last step: open the prototype next to the app, compare them screen by screen, and list any differences in QA.md. Fix the differences, or explain why each one is intentional.
```
