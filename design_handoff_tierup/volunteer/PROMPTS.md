# Prompts for Claude Code: paid or volunteer for independent tutors

Paste these into Claude Code one at a time, from the repo root. Prompt 1 only plans; review `PLAN.md` and answer its questions before you paste prompt 2.

**Setup:** copy this folder into the repo as `design_handoff_tierup/volunteer/`. Keep the earlier handoff folders (`v2/`, `landing/`) if they're there. `FEATURE_SPEC.md` overrides them where they conflict.

---

## Prompt 1: Read and plan (no code yet)

```
We're adding a feature to TierUp: on the independent path, a tutor chooses to tutor for pay (hourly rate, Stripe payments and Stripe Connect payouts) or to volunteer (free for learners, no Stripe, and a downloadable volunteer-hours log instead of earnings). The school path doesn't change.

Read:
1. design_handoff_tierup/volunteer/FEATURE_SPEC.md (the source of truth for this feature)
2. Open design_handoff_tierup/volunteer/TierUp Prototype.html in a browser. Set Path to Independent, then:
   - go through tutor onboarding to step 6, "Paid or volunteer", and try both choices;
   - as Student, browse (Rosa L. and Sam K. are volunteers), use the "Free (volunteers) only" filter, and book Rosa (no payment step);
   - as Tutor, flip the dashboard's Paid / Volunteer switch;
   - as Staff, look at the ID checks table.
3. design_handoff_tierup/volunteer/TierUp Wireframes.html, round 2, group 05 (2n, 2o, 2p).
4. The public pages in the same folder (index.html, pricing.html and the others), for the copy changes in FEATURE_SPEC.md §4.
5. The current code for independent tutor onboarding, discoverability, booking/checkout, Stripe, Meet creation, session confirmation, the tutor dashboard, Trust & Safety and the public pages.

Write PLAN.md with:
- The schema migration (FEATURE_SPEC.md §2) and the backfill for existing tutors and sessions.
- Every place pricing is decided today, and how pricingMode will be fixed at booking time (§3 rules 1–2).
- Stripe changes:
  - Move payouts to Stripe Connect Express (bank / debit instant) if they aren't there already, and remove PayPal everywhere.
  - Charges and payouts are required only for paid listing.
- Meet creation timing: at booking for volunteers, after payment for paid.
- The volunteer-hours rules (learner confirmation, auto-confirm by attendance) and the PDF export with a verify code.
- Every file and component you'll touch, grouped into milestones that match prompts 2–5.
- Tests you'll add for each rule in §3.
- The open questions in §5, plus your own.

Don't write application code yet. Stop and wait for my review.
```

---

## Prompt 2: Data model, mode and server rules

```
Implement milestone 1 from the approved PLAN.md.

- Migration:
  - IndependentTutor.mode (paid | volunteer) and modeChangedAt. Stripe account fields (stripeAccountId, chargesEnabled, payoutsEnabled), and payoutMethod (bank | debit_instant). Remove the PayPal fields and options.
  - Session.pricingMode.
  - VolunteerHourEntry (unique sessionId) and VolunteerLogExport (unique verifyCode).
  - Backfill: existing independent tutors become paid.
- Discoverability: one function, isIndependentListed(tutor), implementing FEATURE_SPEC.md §1 "Listing". Use it everywhere tutors are listed, matched or notified of requests.
- Pricing: a single pricing function that takes (tutor, minutes) and returns {pricingMode, priceCents, serviceFeeCents, platformFeeCents}. Volunteer returns zeros or nulls, and pricingMode = volunteer. Use it in booking, and store the result on the Session.
- Server guards:
  - A volunteer booking never creates a PaymentIntent.
  - A paid booking always does, and fails if the tutor's Stripe account isn't charges- and payouts-enabled.
  - A mode switch never changes booked sessions.
- Seed: make Rosa L. and Sam K. volunteers, to match the prototype.
- Tests: every rule in FEATURE_SPEC.md §3, plus listing for both modes.
```

---

## Prompt 3: Tutor side (onboarding step, Stripe, dashboard, volunteer log)

```
Implement milestone 2: the tutor experience.

- Onboarding: replace the "Rate & payout" step with "Paid or volunteer" (prototype step 6, wireframe 2n).
  - Two radio cards: "Tutor for pay" (tag "Paid · Stripe") and "Volunteer" (tag "Volunteer · Free"). Copy them from the prototype.
  - Paid:
    - Rate input (minimum $10), with the live breakdown (price, TierUp fee 10%, you receive).
    - Payout method: bank or debit instant. Payout schedule.
    - "Set up payouts with Stripe" starts Stripe Connect Express onboarding (account link) and returns to the step. Show "✓ Stripe payout account connected · Bank ••1234" when it's done.
  - Volunteer: the note that the log is kept by TierUp, confirmed by learners and not teacher-signed.
  - The profile preview shows "Free" and "ID check pending · Volunteer" for volunteers.
  - Consent copy: "If you tutor for pay, they also confirm the account your payouts go to."
- Stripe webhooks: handle account.updated to keep chargesEnabled / payoutsEnabled in sync, and re-check the tutor's listing when they change.
- Dashboard (prototype tutor dashboard, wireframe 2p):
  - The "You teach as: Paid | Volunteer" switch, with the note "Switching changes new bookings only". Switching to paid without Stripe ready shows "Finish Stripe setup" and keeps the tutor listed as a volunteer.
  - Volunteer mode:
    - The volunteer hours card: total confirmed hours for the school year, completed sessions marked Confirmed or Waiting for learner, and "Download log (PDF)".
    - Upcoming sessions and requests show "Free" / "Free (volunteer)".
  - Paid mode: the existing earnings card, plus "Payments and payouts run through Stripe."
- Volunteer log PDF, per FEATURE_SPEC.md §1: learner initials only, the footer text and a verify code. Add a public /verify/[code] page that shows only the tutor name, period and total hours.
```

---

## Prompt 4: Learner side (browse, profile, booking, confirmation)

```
Implement milestone 3: the learner experience (prototype Student screens, wireframe 2o).

- TutorCard and profile:
  - Volunteers show "Free" in place of the rate, and the tag "ID-verified · Volunteer".
  - On the profile, "Subjects & rates" becomes "Subjects", and the booking box reads "Free · Volunteer · 30 or 60 min · …".
  - Request responses show " · Volunteer" in place of the rate.
- Browse filter: add "Free (volunteers) only" to Max price. Match me: the reason "Volunteer, so it's free".
- Booking a volunteer:
  - No price breakdown and no payment fields.
  - The note "Free. {Tutor} volunteers their time, so there's nothing to pay."
  - The button "Confirm booking".
  - The Meet note says the link is created "when you book".
  - The parent is notified (no approval).
  - Create the Meet right away.
- Booking a paid tutor: the Stripe Payment Element (card, Google Pay, Apple Pay, no PayPal), labelled "Pay with · secured by Stripe". Hold and capture as before.
- Confirmation and sessions: the "Free · volunteer tutor" tag in place of "Paid".
- The review modal for volunteer sessions:
  - The note "Confirming adds this session to the tutor's volunteer log."
  - It happened: create the VolunteerHourEntry.
  - No-show or Problem: open a Trust & Safety case.
- Auto-confirm job: after 48h, confirm only if attendance proves both were there (both library check-ins, or both in the Meet for at least 80% of the slot).
- Notifications: booking emails for volunteer sessions say "Free · volunteer"; parents get a heads-up (no approve link). Tutors get "1h added to your volunteer log" on confirmation.
```

---

## Prompt 5: Trust & Safety, public site copy, and QA

```
Final milestone.

- Trust & Safety ID checks:
  - A Mode column (Paid / Volunteer). Stripe payout shows "Not needed" for volunteers.
  - The status uses isIndependentListed().
  - Add the off-platform payment phrases from FEATURE_SPEC.md §1 to the chat flags.
- Trust & Safety session log: the payment column shows "Free · volunteer" for volunteer sessions.
- Public site:
  - Update the landing page (both variants), Pricing and the metadata to match the reference HTML in this folder: index.html, index-school-only.html, pricing.html.
  - Copy is exact (FEATURE_SPEC.md §4). The example tutors in variant A are Maya, Arun and Rosa (Volunteer · Free · Online); variant B keeps Maya and Priya.
  - Variant B is now driven by whether the independent path is on.
- Remove every remaining mention of PayPal from code, copy, emails and docs.
- End-to-end tests (Playwright):
  1. An independent tutor onboards as a volunteer, verifies their ID, gets listed, a learner books them with no payment, the learner confirms the session, and the hours appear in the log PDF.
  2. A tutor onboards as paid, completes Stripe onboarding (test mode), is booked and paid, and the payout is released after confirmation.
  3. A tutor switches from paid to volunteer: an existing booking keeps its price, and a new booking is free.
  4. Switching to paid without Stripe ready keeps the tutor listed as a volunteer.
  5. A no-show on a volunteer session adds no hours and opens a Trust & Safety case.
- Visual check: compare the tutor onboarding step, the dashboard (both modes), the booking panel (both modes) and the public pages against the prototype and reference HTML, at 375px and 1280px. Write any differences in QA.md, then fix them or explain why each one is intentional.
```
