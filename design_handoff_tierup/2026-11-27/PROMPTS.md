# TierUp: Two Paths, prompts for Claude Code

These prompts add the **independent path** to TierUp next to the existing **school-connected path**. Run them from the repo root in order, one at a time. Each one ends at a working, testable state.

Put `TierUp Two Paths Wireframes.html` in the repo, for example under `design_handoff_tierup/`. The prompts refer to its screens by ID (2a–2l). Open the file in a browser: every screen has an ID badge.

---

## Prompt 0: Context and plan (paste first)

```
We're extending TierUp with a second way to use the app. Today every user is "school-connected": teachers approve tutors per subject, sessions are free, and tutors earn service hours. Add an "independent" path that doesn't need a school or teacher approval. On it, tutors set an hourly rate and add a payout method, learners pay at booking, and every session runs on Google Meet.

Design reference: design_handoff_tierup/TierUp Two Paths Wireframes.html (screens 2a–2l). These are low-fidelity wireframes. Use the existing high-fidelity prototype and design tokens (README.md) for the look, and the wireframes for structure, copy and behavior. Pink (#D954AA ramp, tag-accent-2) marks the independent path everywhere.

Existing specs still apply: README.md, SCREENS.md, USER_JOURNEYS.md, BACKEND.md. Everything there now describes the "school" path.

Rules for the independent path (enforce them on the server, not only in the UI):
1. Path choice: during onboarding, after Role, the user picks a path: "school" or "independent". A user can add the other path later in Settings, and one account can hold both, per role.
2. No school step and no teacher approval on the independent path. An independent tutor's subjects are active right away.
3. A tutor is discoverable on the independent path only when all of these are true:
   - ID verification passed
   - a payout method is set up
   - a Google account is connected
   - parent consent is approved (if under 18)
   - the tutor isn't paused
4. Rates: the tutor sets a base hourly rate (USD, stored in cents) and can override it per subject. A 30-min session costs half the hourly rate. A rate change applies to new bookings only, so store the rate on each Session at booking time.
5. Fees: a platform fee on the tutor side (default 10%) and a learner service fee (default $1.50 flat). Both are config values, not constants scattered in code.
6. Independent sessions are online only, on Google Meet. Reuse the one-time Meet rules in BACKEND.md: single-use, restricted access, Join opens 10 min before start, the link expires at the end, and a reschedule creates a new Meet. Events are created on the tutor's connected Google account (Calendar API, conferenceData.createRequest). Learner and tutor are attendees, and the learner waits in the lobby until admitted.
7. Payments: the learner pays at checkout (card, Google Pay, PayPal). The Meet link is created only after payment succeeds. Funds are held until the session is confirmed. Then the tutor's share is released to their payout balance.
8. Confirmation: after the session the learner picks "It happened", "No-show" or "Problem". With no answer in 48h, the session auto-confirms. "No-show" or "Problem" puts the payout on hold and opens a refund review.
9. Cancellation: free up to 24h before start (full refund). The first session with a new tutor can be refunded in the first 15 min if it's not a fit.
10. Payouts: bank account (direct deposit), PayPal, or debit card (instant, 1.5% fee). Schedule: weekly (Fridays), every 2 weeks, or monthly. Never store bank or card details ourselves; keep only the provider's account or token IDs.
11. Minors: under-18 learners need a parent to approve payments. Under-18 tutors are paid out to an account a parent or guardian holds, and the parent confirms it in the consent step.
12. Independent sessions don't earn service hours and never appear in school staff queues.
13. Moderation: independent chats and sessions are visible to a platform-level "Trust & Safety" staff role, not to school staff. The chat notice reads "TierUp's safety team can view this chat." The Report button stays everywhere.
14. Booking across paths: any learner who has the independent path (and parent consent if under 18) can book independent tutors. School tutors stay free and keep today's school rules. The learner's path sets the default Browse filter.

Before writing code:
- Read the files above.
- Propose the schema changes, new env vars, and third-party providers. Default suggestion: Stripe Connect (Express) for checkout, holds, fees and payouts; Stripe Identity for the ID check; PayPal through Stripe where it's available, else the PayPal Payouts API, so flag this; and the Google Calendar API with the tutor's OAuth token.
- List the open questions at the bottom of this file, plus any of your own.
- Then wait for my OK.
```

---

## Prompt 1: Data model and path selection (screens 2a, 2b, 2c)

```
Step 1 of the two-paths work.

Schema (Prisma migration):
- PathProfile: id, userId, role(learner|tutor), path(school|independent), createdAt, unique(userId, role, path)
- IndependentTutorProfile: tutorId, baseRateCents, idVerificationStatus(pending|verified|failed), idVerificationRef, payoutProvider(stripe_bank|paypal|debit_instant), payoutAccountRef, payoutSchedule(weekly|biweekly|monthly), googleConnected(bool), googleAccountEmail, googleTokenRef (encrypted), addToCalendar(bool), lobbyEnabled(bool, default true)
- TutorSubjectRate: tutorId, subjectId, rateCents (optional override)
- Session: add path(school|independent), rateCentsAtBooking, priceCents, serviceFeeCents, platformFeeCents, paymentStatus(none|pending|held|captured|refunded|disputed), paymentRef, confirmation(happened|no_show|problem|auto), confirmedAt
- Payout: id, tutorId, periodStart, periodEnd, amountCents, status(scheduled|paid|failed), providerRef, paidAt
- User: make schoolId nullable (independent-only users have no school).
- Add the config table or env for platformFeePct=10, serviceFeeCents=150, instantPayoutFeePct=1.5.

UI:
- Landing (2c): the hero shows both paths. School card: "Find my school →". Independent card: "Find a tutor" and "Tutor for pay". Add "Pricing" to the nav.
- Onboarding: insert step 2 "Path" (2a desktop, 2b mobile). The stepper becomes Role · Path · Subjects · Set up · Consent.
  - School path: the existing School → Subjects → Teacher approval → Consent → Availability.
  - Independent tutor: Subjects → Hourly rate → Payout method → Connect Google → ID check → Parent consent (if under 18).
  - Independent learner: Subjects → Availability → Parent consent (if under 18). No school step.
- Settings: "Your paths", where the user can add the other path later.

Seed: two independent tutors and one independent learner, matching the names and rates in 2g.
Tests: onboarding creates the right PathProfile rows, and the independent path never creates TutorSubject approval rows.
```

---

## Prompt 2: Independent tutor setup (screens 2d, 2e, 2f)

```
Step 2: rate, payout and Google connection for independent tutors.

- Hourly rate (2d):
  - A base-rate input with a hint of the typical range per subject (median of active rates, shown only when there are 5 or more tutors).
  - An optional per-subject override list.
  - A live breakdown: "60 min at $X", "TierUp fee (10%)", "You receive".
  - Validate: whole dollars, $10–$150.
- Payout method (2e):
  - Radio cards for Bank account (Recommended), PayPal, and Debit card (instant, 1.5% fee).
  - Account holder name, and a Payout schedule select.
  - Use Stripe Connect Express onboarding (hosted) for bank and debit. Store only the account ID.
  - Under 18: the account holder must be the parent or guardian from ParentConsent. Show the note from 2e.
- Connect Google (2f):
  - Google OAuth with the calendar.events scope, incremental if they already signed in with Google.
  - Toggles: "Add sessions to my Google Calendar" and "Learner waits in the lobby until I admit them".
  - Store tokens encrypted, and handle revoked tokens: mark googleConnected=false, hide the tutor, and email them.
- ID check: Stripe Identity hosted flow. Store status from the webhook.
- Discoverability: compute it in one server function, isIndependentDiscoverable(tutor), and use it in Browse, Match and request fan-out.
- Webhooks: account.updated, identity.verification_session.*, with idempotency.
```

---

## Prompt 3: Browse, profile and checkout (screens 2g, 2h, 2k)

```
Step 3: learners find and pay independent tutors.

- Browse (2g):
  - Add a Path segmented control (School | Independent). It defaults to the learner's path.
  - The Independent filters add a price-per-hour range and When (Evenings / Weekends).
  - Cards show "$X/hr", an "ID-verified" pink tag, the rating, the city or state instead of the school, and "Next: {slot} · Google Meet".
  - Sort options: price, soonest, rating.
  - Footer note: online only, plus the 15-min first-session refund.
- Profile (2k):
  - Show the "Independent" and "ID-verified" tags, with no teacher endorsement.
  - "Subjects & rates" tags.
  - Booking box: "$X/hr · 30 or 60 min · Online · Google Meet", See times, Message, Report.
- Booking: reuse the overlap grid. For independent sessions, format is locked to Online and the user picks 30 or 60 min.
- Checkout (2h):
  - The slot summary with Change.
  - Pay with Card / Google Pay / PayPal (Stripe Payment Element).
  - A summary: subtotal, service fee, total.
  - Under 18: "My parent approves payments". Create the PaymentIntent and email the parent an approve link. The booking stays "pending parent approval" for up to 12h, then the slot is released.
  - Use a destination charge to the tutor's Connect account, with application_fee = platform fee + service fee, and capture_method=manual or a separate transfer after confirmation (propose which).
  - Server: recheck the slot, the rate and discoverability at payment time. Store rateCentsAtBooking and all fee amounts on the Session.
```

---

## Prompt 4: Meet creation, confirmation and money release (screens 2i, 2l)

```
Step 4: after payment.

- On payment_intent.succeeded (or amount_capturable_updated):
  - Set the Session to confirmed, paymentStatus=held.
  - Create the Google Calendar event on the tutor's account, with conferenceData.createRequest (requestId = sessionId), attendees learner + tutor, and guestsCanInviteOthers=false.
  - Store meetUrl and calendarEventId.
  - If Meet creation fails, retry 3 times with backoff, then refund and notify both users.
- Confirmation screen (2i):
  - A "✓ Paid · $X" tag.
  - A Google Meet card with the link and Join Meet, enabled only from start−10m to the end.
  - "Add to Google Calendar" (an .ics or Google link for the learner), Receipt (a Stripe receipt URL), and Report.
- After the session (2l):
  - Show the Meet attendance (join and leave times from the Meet REST API conferenceRecords where available).
  - The learner picks It happened / No-show / Problem, then "Confirm & rate", which reuses the review modal.
  - It happened (or auto after 48h, via a job): capture or transfer, and add the tutor share to the next Payout.
  - No-show / Problem: paymentStatus=disputed, and create a Report for Trust & Safety, who can refund fully or partly, or release.
- Cancellation: free with a full refund until 24h before. Later: no refund unless the tutor cancels (then always a full refund). Delete the calendar event when a session is cancelled. A reschedule creates a new event and a new Meet.
- First-session 15-min refund: the learner can press "Not a fit" in the first 15 min of the first session with that tutor. The tutor gets nothing for that session.
```

---

## Prompt 5: Independent tutor dashboard and payouts (screen 2j)

```
Step 5: the tutor dashboard for the independent path.

- If the tutor has both paths, a segmented control at the top: "School · {hours} hrs" | "Independent". Each side keeps its own data.
- Show "Rate: $X/hr · Edit", which links to the rate settings.
- Earnings card for the current month:
  - total earned and session count
  - "$X waiting for learner confirm" (held)
  - "Next payout {day} · $X", with the masked payout destination
- Today card: sessions with the learner, subject and price, the Meet link, and Join Meet.
- Payouts list: date, session count, amount, and a Paid / Scheduled / Failed tag. "Payout settings" opens the payout screen.
- Payout job: on each tutor's schedule, sum the released amounts not yet paid and create a Payout through Stripe (instant payouts charge the 1.5% fee). Handle the payout.paid and payout.failed webhooks.
- Export: CSV of independent earnings for a date range, for the tutor's or the family's tax records.
```

---

## Prompt 6: Trust & Safety, notifications, mobile and QA

```
Step 6: wrap up.

- Add a platform-level role, "trust_safety". It sees independent threads, sessions, Meet attendance, disputes and reports, and nothing from school-path data. School staff never see independent data.
- Change the chat notice on the independent path to "TierUp's safety team can view this chat." Keep the automatic phone, social and email flagging.
- Notifications:
  - Learner: payment receipt plus the Meet link, a 1h reminder, a confirm-the-session nudge at the end and again at 24h, refund results.
  - Tutor: new paid booking, a cancellation, payout sent or failed, ID or Google connection problems.
  - Parent: approve-payment requests (learner), booking and payout notices (tutor), session summaries if opted in.
- Mobile: build 2b, 2f, 2i and 2l as the mobile layouts. The rest should collapse responsively.
- Tests:
  - Discoverability rules.
  - Fee math (30 and 60 min, rate override, rate changed after booking).
  - The refund and cancellation windows.
  - Auto-confirm after 48h.
  - Meet is never created before payment, and never reused.
  - A tutor can't be discoverable without payout, ID and Google set up.
  - School staff can't read independent data.
- Do an accessibility pass on the new screens: real inputs and labels for the radio cards, and 4.5:1 contrast for the pink tags.
```

---

## Open questions to settle with the client

1. **Minimum age:** can under-18s tutor for pay at all, or only from 16 with a guardian-held payout account?
2. **PayPal payouts:** is Stripe's PayPal support enough in the launch market, or do we integrate PayPal Payouts directly?
3. **Fees:** confirm the platform fee (10% placeholder) and the learner service fee ($1.50 placeholder).
4. **Rate limits:** set a floor and ceiling for hourly rates ($10–$150 placeholder)?
5. **Meet owner:** use the tutor's own Google account (as designed in 2f), or a TierUp Workspace organizer so restricted access and attendance reports work for everyone? Personal Gmail accounts have fewer Meet controls.
6. **Cross-path rules:** can a school-path tutor also take paid independent sessions with students from their own school? Should that be restricted to avoid conflicts with the school program?
7. **Taxes:** who issues tax forms (for example 1099-K in the US) for tutors over the threshold? Stripe Connect can handle this if it's configured.
