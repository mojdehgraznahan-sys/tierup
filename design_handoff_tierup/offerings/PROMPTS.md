# Prompts for Claude Code: volunteer, paid directly, paid with Stripe

Paste these into Claude Code one at a time, from the repo root. Prompt 1 only plans. Review `PLAN.md` and answer its questions before you paste prompt 2.

**Setup:** copy this folder into the repo as `design_handoff_tierup/offerings/`. Keep the earlier handoff folders (`v2/`, `landing/`). If an earlier `volunteer/` folder exists, **delete it**, because this package replaces it. `FEATURE_SPEC.md` wins where anything conflicts.

---

## Prompt 1: Read and plan (no code yet)

```
We're changing how independent tutors on TierUp offer sessions and get paid. Every independent tutor starts as a volunteer (free). Paid tutoring is an optional add-on with an hourly rate, paid directly between families (no setup; learners pay TierUp a $1 booking fee) and/or through TierUp with Stripe (optional). Stripe setup must never block volunteering or direct payment. The school path doesn't change.

Read:
1. design_handoff_tierup/offerings/FEATURE_SPEC.md (the source of truth)
2. Open design_handoff_tierup/offerings/TierUp Prototype.html in a browser. Set Path to Independent, then:
   - onboard as a tutor to step 6, "How you tutor". Tick Paid, try both ways to get paid, and start Stripe setup;
   - as Student, compare Arun (free or $18/hr; direct + Stripe), Theo (paid only, direct only), Rosa (volunteer only) and Sam (volunteer + direct). Book Arun and try every Session type / How you'll pay combination;
   - as Tutor, use the dashboard's "You offer" and "Get paid" switches;
   - as Staff, look at the ID checks table.
3. design_handoff_tierup/offerings/TierUp Wireframes.html, round 2, group 05 (2n, 2o, 2p).
4. The public pages in the same folder, for the copy changes in FEATURE_SPEC.md §9.
5. The current code for independent onboarding, tutor settings, discoverability, booking/checkout, Stripe, Meet creation, confirmation, the dashboard, Trust & Safety, chat filtering, notifications and the public pages.

Write PLAN.md with:
- The schema migration (FEATURE_SPEC.md §7), with the CHECK constraints and the backfill.
- Where session type and payment method get fixed at booking time, and a single function that prices a booking for all three cases.
- Stripe:
  - The $1 booking fee on TierUp's own account.
  - Connect for Stripe-paid sessions. Account type for under-18 tutors (Standard with a guardian owner, versus 18+ only with Express): per FEATURE_SPEC.md §6, recommend one and flag it.
  - stripeStatus kept in sync from webhooks.
- The direct-payment instructions model, and its access rules (§4, §8 rule 5), including audit logging.
- Meet creation timing per payment method.
- Every file and component you'll touch, grouped into milestones that match prompts 2–6.
- Tests for each rule in §8.
- The open questions in §10, plus your own.

Don't write application code yet. Stop and wait for my review.
```

---

## Prompt 2: Data model, settings and server rules

```
Implement milestone 1 from the approved PLAN.md.

- Migration (FEATURE_SPEC.md §7):
  - IndependentTutor offering flags with their CHECK constraints, and stripeStatus.
  - DirectPayInstructions (encrypted text, owned by the tutor's parent).
  - The new Session fields: sessionType, payMethod, the fee fields, directAckAt.
  - VolunteerHourEntry and VolunteerLogExport, if they don't exist yet.
  - The backfill as planned.
- One service, updateTutorOfferings(), that enforces §8 rule 4 and applies to new bookings only.
- isIndependentListed(tutor): ID verified, profile complete, consent (if under 18), not paused. Google is required only for online. Stripe must never affect listing.
- priceBooking(tutor, minutes, sessionType, payMethod) → {sessionType, payMethod, priceCents, serviceFeeCents, platformFeeCents, bookingFeeCents}.
- Server guards for §8 rules 1–3 and 6.
- Access control for payment instructions (§8 rule 5), with a log of every read.
- Seed data to match the prototype:
  - Arun: volunteer + paid $18, direct + Stripe ready.
  - Theo: paid $22, direct only.
  - Rosa: volunteer only.
  - Sam: volunteer + paid $15, direct.
- Tests: every rule in §8, plus listing.
```

---

## Prompt 3: Tutor side (onboarding, consent, dashboard, Stripe)

```
Implement milestone 2: the tutor experience (FEATURE_SPEC.md §2, prototype step 6 and the tutor dashboard, wireframes 2n and 2p).

- Onboarding step 6, "How you tutor", replaces the old rate or paid-or-volunteer step:
  - The Volunteer card, ticked by default.
  - The Paid card, unticked: rate (min $10) and "How you get paid (pick one or both)" with Directly ticked by default and Stripe optional.
  - The Stripe status row with "Start Stripe setup". It opens Stripe onboarding in a new tab, and returns with the status pending or ready.
  - Validation as in the spec. Copy is from the prototype.
- Consent step: when the tutor uses direct payment, the parent fills in the payment instructions field. The parent can also do this later from their own account.
- Profile preview: the price text and badge per the spec.
- Dashboard:
  - The "You offer" bar and the "Get paid" row, with the guard messages.
  - The volunteer-hours card.
  - The paid card: Stripe earnings when ready, the dashed "setting up" explainer otherwise, and the "Paid directly" summary with the "Edit instructions" link (parent-only).
  - Requests show Free (volunteer) or $X, and are blocked when that offering is off.
- Stripe:
  - Connected account onboarding per the approved account type.
  - The account.updated webhook keeps stripeStatus in sync.
  - Stripe going from ready to restricted switches off only the Stripe payment option, never the listing.
- Notifications: "Stripe setup started" email to the parent/guardian; "Stripe approved" to the tutor.
```

---

## Prompt 4: Learner side (cards, profile, booking, confirmation)

```
Implement milestone 3: the learner experience (FEATURE_SPEC.md §3, prototype Student screens, wireframe 2o).

- TutorCard and profile: the price text ("Free", "$X/hr", "Free or $X/hr"), the badges, the booking-box meta, and the "Paid sessions: how you can pay" list.
- The browse price filter as specified; Match me reasons.
- Booking panel:
  - Session type (only when the tutor offers both; default Free). How you'll pay (only when both methods are available; default Through TierUp).
  - Volunteer: Confirm booking; the Meet is created at booking.
  - Direct:
    - The two rows (rate to the tutor's family, $1 TierUp booking fee) and the note.
    - The required acknowledgement checkbox. The button is disabled until it's ticked, and the server checks it too.
    - The booking-fee card payment on TierUp's own Stripe account. "Pay $1.00 booking fee & book". The Meet is created at booking.
    - Under 18: the parent approves, then receives the payment instructions by email and in their view.
  - Stripe: the breakdown plus the Payment Element (card, Google Pay, Apple Pay). The Meet is created after payment.
  - The cancellation note for each type.
- Confirmation and session pages: the tags and the direct note per the spec.
- After the session: It happened / No-show / Problem, handled per type. Direct no-shows refund the $1 and open a Trust & Safety case.
- Copy is exact from the prototype.
```

---

## Prompt 5: Safety, Trust & Safety and the public site

```
Implement milestone 4.

- Chat filter: keep blocking payment handles and phrases (Venmo, Zelle and Cash App handles, "pay me directly", "skip the booking"). Each hit creates a Trust & Safety report, "Payment details shared in chat", with actions: refund the $1 fee, warn, pause the tutor, remove the payment instructions.
- Trust & Safety ID checks: the Offers and Stripe (optional) columns, and status from isIndependentListed(). Session log payment column per FEATURE_SPEC.md §5.
- Public site: update the landing page (both variants), Pricing and the metadata to match the reference HTML in this folder (index.html, index-school-only.html, pricing.html). The copy is exact (§9). Pricing calculates both example blocks from config: rate 20, minutes 60, service fee 1.50, platform fee 10%, booking fee 1.00.
- Remove any remaining copy that suggests a teen's own Venmo, or that Stripe is required to tutor for pay.
```

---

## Prompt 6: End-to-end tests and visual QA

```
Final milestone.

Playwright end-to-end tests:
1. A new independent tutor finishes onboarding without touching paid tutoring: listed as a volunteer, booked for free, the learner confirms, and the volunteer log PDF shows the hours.
2. The tutor turns on paid with Direct only: a learner books paid-direct, the $1 fee is charged on TierUp's account, the parent receives the payment instructions, and the learner never sees them.
3. The tutor starts Stripe setup (test mode). While it's pending, only Free and Direct are offered. After it's approved, Through TierUp appears, and a Stripe booking holds and then releases the payment.
4. Guards: turning off the last offering, and turning off the last way to get paid, are both refused. A direct booking without the acknowledgement is refused on the server.
5. A chat message with a Venmo handle is blocked and creates a Trust & Safety report.
6. Cancelling a direct booking 24h or more ahead refunds the $1 fee.

Visual QA: compare against the prototype and reference HTML at 375px and 1280px: step 6, the tutor dashboard (Stripe none / pending / ready), the booking panel (all three types), the confirmation pages, and the public pages. Write any differences in QA.md, then fix them or explain why each one is intentional.
```
