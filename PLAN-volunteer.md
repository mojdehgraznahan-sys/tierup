# PLAN: paid or volunteer on the independent path (handoff 2026-12-01)

Source: `design_handoff_tierup/volunteer/` (extracted from `2026-11-30/tierup-volunteer-handoff.zip`). Both were removed on 2026-12-02 when the offerings handoff replaced them; they are in git history.
`FEATURE_SPEC.md` is the source of truth and wins over the v2 and landing handoffs. Copy comes from
`TierUp Prototype.html` (Path → Independent), wireframes round 2 group 05 (2n, 2o, 2p), and the public HTML.

The finished v2 plan (M1–M8, with its progress log) moved to `PLAN-v2.md`. The decisions recorded there still
apply unless this plan says otherwise.

**Status: plan only. No application code until this is reviewed, and the questions in §9 are answered.**

---

## 0. What's already true, and where the spec doesn't match this codebase

The spec was written against a generic model. Here's how it maps onto our code, and where I suggest we keep what
we have:

| Spec says | Our code today | Proposal |
|---|---|---|
| `IndependentTutor` | `IndependentTutorProfile` (one row per tutor) | Same model, add the new fields there. |
| `Session` | `TutoringSession` (`Session` is the NextAuth table) | Same model, add `pricingMode`. |
| Move payouts to Stripe Connect Express | **Already done**: Accounts v2, Express dashboard, `recipient` config, separate charges and transfers, our own payout job, bank or instant debit card. | Nothing to move. |
| Remove PayPal | No PayPal UI or flow exists. Left over: the `paypal` value in the `PayoutProvider` enum, one type in `setup/forms.tsx`, one comment in `stripe.ts`. | Remove all three. Keep "paypal me" in the chat filter, because that flags a request to pay outside TierUp; it isn't a payment option. (Q2) |
| `stripeAccountId`, `stripeChargesEnabled`, `stripePayoutsEnabled`, `payoutMethod` | `payoutAccountRef`, `payoutsEnabled`, `payoutProvider` (`stripe_bank` / `debit_instant`) | **Keep our names.** A rename touches about 15 files and gains nothing. (Q1) |
| Listing needs `charges_enabled` and `payouts_enabled` | Under separate charges and transfers, **TierUp** is the merchant. A connected account with the recipient config never takes charges, so it has no `charges_enabled`. Our `payoutsEnabled` already means "transfers active and payouts active". | "Stripe ready" = `payoutAccountRef` set and `payoutsEnabled`. This one condition covers both of the spec's flags. (Q1) |
| Listing needs "Google connected, if they offer online sessions" | Decided 2026-11-27 and again 2026-11-30: TierUp's Workspace organizer hosts every Meet, and "Connect Google" is optional. Since M8, every independent tutor signs in with a Gmail address anyway. | **Don't add the Google rule.** (Q3) |
| `VolunteerLogExport.pdfUrl` | We store no user files (decided 2026-11-30: no uploads, no file storage). | Store the export's details and totals, and rebuild the PDF on request from those. Drop `pdfUrl`. (Q8) |
| Auto-confirm when "both joined the Meet for at least 80% of the slot" | `MeetAttendance` exists, but **nothing ever writes it**. | New job: read Meet participants after a session ends (§5). (Q6) |
| Late cancellation "counts against the learner's reliability" | There's no reliability measure. | Count it and show it to Trust & Safety, with no automatic penalty in v1. (Q7) |
| Variant B shows "while the independent path is off" | Already the case: `INDEPENDENT_PATH` picks the landing variant. | Copy changes only. |
| Price filter, rate steps $10–$150 | Same (`RATE_MIN_CENTS`, `RATE_MAX_CENTS`). | No change. |

---

## 1. Schema migration (spec §2)

One migration, `volunteer_mode`:

```prisma
enum TeachingMode { paid volunteer }
enum PricingMode  { free_school paid volunteer }
enum VolunteerHourSource { learner_confirmed auto_attendance trust_safety }   // trust_safety: Q5

enum PayoutProvider { stripe_bank debit_instant }   // paypal removed

model IndependentTutorProfile {
  + mode             TeachingMode @default(paid)
  + modeChangedAt    DateTime?
  /// Asked to switch to paid while Stripe wasn't ready: stays volunteer until the webhook sees Stripe ready.
  + paidRequestedAt  DateTime?
  // baseRateCents stays, and is kept while volunteering, so switching back pre-fills it.
}

model TutoringSession {
  + pricingMode       PricingMode @default(free_school)   // fixed at booking, never recomputed
  /// Volunteer sessions: when Trust & Safety decided a No-show/Problem case (money cases use paymentStatus).
  + caseDecidedAt     DateTime?
  + volunteerHour     VolunteerHourEntry?
}

model VolunteerHourEntry {
  id String @id @default(cuid())
  tutorId String
  sessionId String @unique          // spec §3 rule 4: once per session
  minutes Int
  source VolunteerHourSource
  confirmedAt DateTime
  @@index([tutorId, confirmedAt])
}

model VolunteerLogExport {
  id String @id @default(cuid())
  tutorId String
  periodStart DateTime
  periodEnd DateTime
  totalMinutes Int
  sessionCount Int
  verifyCode String @unique        // 10 characters from an alphabet with no look-alikes, e.g. "TU-7KQ4-M9XW"
  createdAt DateTime @default(now())
}
```

**Backfill, in the same migration's SQL:**
- `UPDATE "IndependentTutorProfile" SET mode = 'paid'`. This is the column default anyway.
- `UPDATE "TutoringSession" SET "pricingMode" = 'paid' WHERE path = 'independent'`. Every independent session so far
  was priced. School sessions keep the default, `free_school`.
- `paypal` can be dropped from the enum without a data fix: no row uses it, since the UI never offered it. The
  migration checks that first and fails loudly if a row does use it.
- All tutor data is demo data (the 2026-11-30 decision), so there's no grace period.

---

## 2. Where the price is decided, and how `pricingMode` becomes fixed (spec §3 rules 1–2)

**Where the price is decided today:**

| Where | What it does | Change |
|---|---|---|
| `policies/independent.ts`, `priceFor()` and `rateFor()` | The pure math | Wrapped by the new `quote()` |
| `independent-booking.ts`, `startCheckout()` | The **only** place a session's price is stored | Calls `quote()`, and splits into a volunteer branch and a paid branch |
| `independent-booking.ts`, `subjectRates()`, browse, match, profile | What learners see | Reads the mode, and shows "Free" for volunteers |
| `requests.ts`, `response-card.tsx` | Rates on request responses | " · Volunteer" |
| `independent-times.tsx`, `checkout/summary.tsx`, `price-breakdown.tsx` | Price shown in the booking panel | Hidden for volunteers |
| `wizard.tsx`, `setup/forms.tsx` (rate) | The tutor's live breakdown | Only in paid mode |
| `earnings.ts`, `trust-safety.ts`, `threads.ts`, `messaging.ts` | Read the stored session price | Read `pricingMode`; volunteer sessions are skipped or labelled |

**The new single function** goes in `policies/independent.ts` and is pure:

```ts
quote(tutor: { mode, baseRateCents, payoutAccountRef, payoutsEnabled }, subjectRateCents, minutes)
  → { pricingMode: "volunteer", rateCentsAtBooking: null, priceCents: null, serviceFeeCents: null, platformFeeCents: null }
  | { pricingMode: "paid", rateCentsAtBooking, priceCents, serviceFeeCents, platformFeeCents, totalCents }
```

This is the only source of pricing fields. It throws when the mode is paid but Stripe isn't ready (rule 3).

**Fixing the mode at booking:** inside `startCheckout`'s transaction, which already holds the advisory locks, we
read the tutor's mode **in the transaction**, call `quote()`, and write `pricingMode` and the price fields on the
new session. Nothing ever writes them again. A mode switch updates only `IndependentTutorProfile` (rule 2), and the
switch never touches `TutoringSession`. A test checks this.

**Race:** the tutor switches modes while a learner is in checkout. The session keeps the mode read at booking
time. A paid session's charge is already created against its stored total, so the switch has no effect on it.

---

## 3. Listing: one function, `isIndependentListed` (spec §1 "Listing")

Today the same rule lives in two places: `isIndependentDiscoverable()` (in memory) and
`discoverableIndependentTutor()` (a Prisma `where`). I'll rename the pair to
`isIndependentListed()` / `independentListedWhere()` and change the rule to:

- **Both modes:** ID verified, profile complete and not hidden, onboarded, holds the independent tutor path,
  parent consent if under 18, not paused by Trust & Safety.
- **Paid also:** a rate, `payoutAccountRef`, and `payoutsEnabled`.
- **Volunteer:** no rate, and no Stripe.

The where-clause becomes `OR: [{ mode: "volunteer" }, { mode: "paid", baseRateCents: not null, payoutAccountRef: not null, payoutsEnabled: true }]`.

A test keeps the two forms in agreement. It already exists in `discovery-v2.test.ts`; I'll extend it to cover
both modes.

**Callers** (all of these already go through the pair): browse, match, profile, booking, request fan-out
(`requests.ts`), Trust & Safety's ID checks, and the setup checklist (`independentSetup()`). The setup checklist
drops "Hourly rate" and "Payout method" for volunteers.

**Switching to paid while Stripe isn't ready** (spec: "stays listed as a volunteer"): the switch sets
`paidRequestedAt` and leaves `mode = volunteer`. It then sends the tutor to Stripe onboarding.
`syncPayoutAccount()` runs from the `account.updated` webhook and when the tutor returns from Stripe. When it sees
`paidRequestedAt` set and Stripe ready, it flips `mode` to paid, sets `modeChangedAt`, and clears
`paidRequestedAt`. Until then the dashboard shows "Finish Stripe setup".

A **new** paid tutor without Stripe isn't listed at all, as the spec says. Only a switch keeps the tutor listed as
a volunteer.

---

## 4. Stripe changes

- **Volunteer booking:** never calls `getPayments().createCharge` (rule 1). A test checks this with a spy on
  `FakePaymentsProvider`.
- **Paid booking:** always creates a charge. `quote()` refuses if Stripe isn't ready (rule 3). The listing check
  already stops this, and `quote()` is the second guard.
- **Webhook `account.updated`:** already syncs `payoutsEnabled`. It adds the `paidRequestedAt` → paid flip (§3).
  It also emails the tutor if Stripe stops being ready: a paid tutor becomes hidden. They aren't moved to
  volunteer automatically, because that would silently make their new sessions free (Q4).
- **Payment Element:** card, Apple Pay and Google Pay are already on in test mode. Add the label
  "Pay with · secured by Stripe", and remove the "(and PayPal once available)" comment.
- **Onboarding step 6 and Stripe:** see Q9. My default is that payouts are set up right after Finish, at
  `/dashboard/setup/payout`, as today. Step 6 shows "Stripe payout account not set up yet · You'll set it up next".
- The "Stripe enablement to-do" list (memory) gets one new item: a volunteer booking end to end in test mode. It
  doesn't need Stripe at all, so it can be checked first.

---

## 5. Meet timing, and what happens after a session

### Meet creation
- **Volunteer, online:** at booking. `startCheckout`'s volunteer branch creates the session as
  `status: confirmed, paymentStatus: none`, with no hold and no `payToken`. It then calls a renamed
  `afterBooking(sessionId)`, which creates the Meet now (online) or sends the booked emails (library).
- **Paid:** unchanged. The Meet is created after payment, from `syncPayment`.
- `ensureMeet()` and `retryMeets()` today require `paymentStatus: "held"`. The new condition is
  `pricingMode = volunteer` **or** `paymentStatus = held`. If a volunteer Meet still fails after 3 tries, the
  session is cancelled with no refund, and both people get the "We couldn't create the Google Meet" email.

### Every `paymentStatus: "held"` check, reviewed

| Code | Volunteer behaviour |
|---|---|
| `ensureMeet`, `retryMeets` | As above |
| `settleIndependentReview` | "It happened": create a `VolunteerHourEntry` (source `learner_confirmed`, minutes = `durationMin`), set `confirmation`. "No-show" or "Problem": set `confirmation`, which opens a T&S case. No hours. |
| `confirmNudges` | Also nudges volunteer sessions (`pricingMode: volunteer, confirmation: null`) |
| `autoConfirm` | Paid: unchanged. Volunteer: after 48h, **only** if attendance shows both people were there (below). Otherwise it stays unconfirmed, with no hours. |
| `cancelIndependent` | Volunteer: either side can cancel up until the start, with no money involved. If the learner cancels less than 24h ahead, it's counted (Q7). |
| `reviewQueue`, `decideReview` | Shows volunteer cases (`pricingMode: volunteer`, `confirmation` in no_show/problem, `caseDecidedAt` null). The decisions are "Count the hours" or "No hours" (Q5). |
| `runPayouts`, `earningsView` | Already exclude volunteer sessions, which are never `captured`. Tests check this. |

### Attendance evidence for auto-confirm
- **Library:** both `learnerCheckInAt` and `tutorCheckInAt` are set. This data already exists.
- **Meet:** a new job, `meet-attendance`. After `endMeetings` closes a conference, the job reads
  `conferenceRecords.participants` and `participantSessions` (the same Meet API and scope that `fetchTranscript`
  already uses). It writes `MeetAttendance` rows and matches each participant to the learner or the tutor by
  their Google user ID. Since M8, both sides of the independent path sign in with Google, so we hold their
  Google `providerAccountId`.
  - **Risk:** Meet's `signedinUser.user` should be the same ID as the sign-in `sub`. I'll verify this with one real
    test meeting before relying on it.
  - If a participant can't be matched, they count as absent. Auto-confirm is the safe default to lose: nobody gets
    hours they didn't earn.
- **80% rule:** for each person, add up `[joinedAt, leftAt]` clipped to the booked slot. Both totals must be at
  least 0.8 × `durationMin`. This is a pure function, `attendanceProves()`, in `policies/session.ts` and is unit
  tested.
- Auto-confirm writes the hour entry with source `auto_attendance`.

### Volunteer-hours log
- **Dashboard card:** confirmed hours for the current school year (`schoolYear()` in `hours.ts`, Aug 1 – Jul 31),
  plus the completed volunteer sessions marked "Confirmed" or "Waiting for learner".
- **Download log (PDF):** `GET /api/volunteer-log?from&to`, defaulting to the school year. Each download records
  a `VolunteerLogExport` row with a new verify code. The PDF is built with `pdf-lib`, like `hours-export.ts`.
  - Contents: tutor name, period, one row per session (date, subject, duration, Online or library,
    **learner initials only**), and the total.
  - Footer: "Issued by TierUp. Confirmed by learners. Not signed by a school."
  - The verify URL and code are printed on the PDF.
- **`/verify/[code]`:** public and rate-limited. It shows only the tutor's name, the period, the total hours,
  the session count and the date issued. It never shows learner names or initials (rule 5).
  - It lives outside the `(app)` group, so no sign-in is needed, and it's set to `noindex`.
- Never "service hours": a copy test greps volunteer surfaces for the phrase.

### 5a. One free session at a time (decided 2026-12-01)
- **Rule:** a learner can have at most **1** upcoming free session on the independent path. A session is upcoming
  when it's `pricingMode = volunteer`, `status = confirmed`, and its slot hasn't ended. Once it ends, or is
  cancelled, the learner can book another. Paid bookings are never capped, and neither are school sessions.
- **Where it's enforced:** in `startCheckout`'s volunteer branch, inside the transaction, after the learner's
  advisory lock is taken. Two bookings at the same moment can't both get through.
  - Error: "You already have a free session booked ({Tutor}, {when}). You can book another free session after
    it, or book a paid tutor now."
- **Where learners see it:**
  - Browse, profile and match still list volunteers, because hiding them would be confusing.
  - The volunteer booking panel shows the same message in place of "Confirm booking", with a link to the booked
    session.
  - Volunteers' replies to a learner's request show the note too.
- **The limit is a named constant** (`MAX_UPCOMING_FREE_SESSIONS = 1` in `policies/independent.ts`), so changing
  it later is one line.

---

## 6. Milestones (match PROMPTS.md prompts 2–5)

### M1: data model, mode and server rules (prompt 2)
- `prisma/schema.prisma`, plus the new migration with its backfill (§1)
- `src/server/policies/independent.ts`: `quote()`, `isIndependentListed()`, `independentSetup()` by mode, `attendanceProves()`
- `src/server/policies/discoverability.ts`: `independentListedWhere()`, with every caller renamed
- `src/server/services/independent-booking.ts`: volunteer branch in `startCheckout` (with the one-free-session cap, §5a), `afterBooking`
- `src/server/services/independent-sessions.ts`: the "held" checks from §5, plus the hour entry in `settleIndependentReview`
- `src/server/services/independent-setup.ts`: `setMode()` (with the `paidRequestedAt` logic), `syncPayoutAccount` flip
- `src/server/services/requests.ts`, `profile-page.ts`, `threads.ts`, `messaging.ts`: mode-aware price text
- `src/components/setup/forms.tsx`, `integrations/payments/stripe.ts`: PayPal leftovers
- `prisma/seed/index.ts`: Rosa L. and Sam K. become volunteers (with no Stripe account), plus a few confirmed volunteer sessions for Rosa so her log has rows
- Tests: §7, rules 1–4 and 6, plus listing in both modes

### M2: tutor side (prompt 3)
- `src/lib/onboarding-steps.ts`: the `rate` step's label becomes "Paid or volunteer" (the key stays `rate`)
- `src/components/onboarding/wizard.tsx`, `lib/validation/onboarding.ts`, `services/onboarding.ts`: the step 6 radio cards, paid fields (rate ≥ $10, live breakdown, payout method, schedule), the volunteer note, profile preview "Free" and "ID check pending · Volunteer", the consent copy, and the finish toasts
- `src/components/dashboard/independent-dashboard.tsx`, `app/(app)/dashboard/actions.ts`: the "You teach as: Paid | Volunteer" switch, "Switching changes new bookings only", "Finish Stripe setup", the volunteer hours card, "Free" on upcoming sessions and requests, and "Payments and payouts run through Stripe." in paid mode
- `src/app/(app)/dashboard/setup/*`: the checklist by mode. Volunteers don't see the rate and payout pages.
- New: `src/server/services/volunteer-log.ts` (data, PDF, export row), `src/app/api/volunteer-log/route.ts`, `src/app/verify/[code]/page.tsx`
- `src/server/services/stripe-webhooks.ts`: the flip on `account.updated`
- `src/server/email/templates.ts`: an email when Stripe stops being ready (already exists as `setupProblemEmail`) and "You now tutor as a volunteer / for pay"

### M3: learner side (prompt 4)
- `independent-browse.tsx`, `path-tutor-card.tsx`, `profile-view.tsx`, `response-card.tsx`, `find-controls.tsx`: "Free", "ID-verified · Volunteer", "Subjects" instead of "Subjects & rates", "Free · Volunteer · 30 or 60 min · …", the "Free (volunteers) only" filter (`maxCents: 0`), and the match reason "Volunteer, so it's free"
- `independent-times.tsx`, `tutors/[id]/book/*`: the volunteer panel ("Free. {Tutor} volunteers their time…", "Confirm booking", Meet "when you book"). A volunteer booking goes straight to `/booked/[id]`, with no `/checkout`.
- `checkout/payment-form.tsx`, `summary.tsx`: "Pay with · secured by Stripe"
- `booked/[sessionId]`, `sessions/*`, `upcoming-row.tsx`, `session-panel.tsx`: the "Free · volunteer tutor" tag
- `review-button.tsx`, `lifecycle.ts`: the volunteer note in the review modal and the toasts
- `jobs/index.ts`, `integrations/meet/*`: the `meet-attendance` job, `listParticipants()` on the provider (Google plus fake), and attendance-based auto-confirm
- `templates.ts`: booking emails say "Free · volunteer"; a parent FYI (no approve link) for under-18 learners using the existing `parentBookingEmail`; "1h added to your volunteer log" to the tutor

### M4: Trust & Safety, public site, QA (prompt 5)
- `trust-safety.ts`, `safety/page.tsx`: the Mode column, "Not needed" for a volunteer's Stripe payout, status from `isIndependentListed()`, volunteer cases in the review queue, "Free · volunteer" in the session log, and the late-cancel count (Q7)
- `lib/moderation.ts`: the spec's phrases are already there (venmo, cash app, zelle, pay me directly). Add "pay me directly" variants and `$`-amount + "cash" phrases. Flag more strongly when the sender is a volunteer tutor (Q10).
- `components/site/site.tsx`, `app/(public)/page.tsx`, `pricing/page.tsx`, `for-schools/page.tsx`, metadata: the exact copy from §4 and the diff against the built landing handoff. Variant A's example tutors become Maya, Arun and Rosa L. (Volunteer · Free · Online).
- Remove remaining PayPal mentions from docs (`PLAN-v2.md` notes stay as history).
- E2E: the 5 flows in PROMPTS.md prompt 5 (Stripe flows use `FakePaymentsProvider`, as the existing e2e tests do)
- Visual check at 375 and 1280 against the prototype and the reference HTML; differences go in `QA.md`

---

## 7. Tests, one or more per spec §3 rule

| Rule | Test |
|---|---|
| 1. Price only from the mode at booking; volunteer never creates a PaymentIntent; paid always does | integration `independent-booking.test.ts`: book a volunteer → `pricingMode=volunteer`, null prices, `paymentStatus=none`, `createCharge` not called. Book a paid tutor → a charge is created for `priceCents + serviceFeeCents`. Unit tests for `quote()`. |
| 2. A mode switch never changes booked sessions | integration: paid booking → switch to volunteer → the session's price and `pricingMode` are unchanged, and a new booking is free. And the reverse. |
| 3. Paid needs Stripe ready | unit `quote()` throws; integration: a paid tutor with `payoutsEnabled=false` is not listed and `startCheckout` refuses; switching to paid without Stripe stays volunteer and listed; webhook sync flips it |
| 4. Hours only by the rules, once per session | integration: "It happened" creates 1 entry; a second review or the auto-confirm job creates nothing more (unique). No-show and Problem create none and appear in the T&S queue. Auto-confirm with/without check-ins, and with 79% vs 80% Meet attendance (unit `attendanceProves()`). |
| 5. PDF has initials only; the verify code shows only the total and period | integration: the PDF text (via `pdf-lib`) contains "R. L." and never a learner's full name; `/verify/[code]` data has no learner fields; an unknown code shows "Not found" |
| 6. Only T&S sees independent data | extend `path-isolation.test.ts`: volunteer hours, exports and cases are invisible to school staff |
| Free-session cap (§5a) | integration: a 2nd volunteer booking while one is upcoming is refused, even with a different volunteer; booking at the same moment from two calls lets only one through; after the first ends or is cancelled, a new one is allowed; paid bookings are unaffected. E2E: the panel shows the message. |
| Listing in both modes | `discovery-v2.test.ts`: the in-memory and query forms agree over a matrix (mode × Stripe × ID × consent × paused × profile) |
| Payouts | `earnings.test.ts`: volunteer sessions never enter a payout |

---

## 8. Risks
- **Meet participant matching** (§5). If the Google user IDs don't match, Meet-based auto-confirm never fires.
  Volunteer sessions then need the learner's answer, and library check-ins still work. I'll test this with a
  real meeting in M3.
- **Free sessions invite no-shows.** Booking costs nothing, so there's nothing to lose. Reduced by the one-free-session cap (§5a), plus Q7.
- **Off-platform payment** (a volunteer asking for cash). The chat filter helps; reports go to T&S.
- **The log being mistaken for service hours.** The copy and the PDF footer say it isn't school-signed. Spec Q1
  (whether schools accept it) stays with you.

---

## 9. Questions for you (my recommendation is first in each)

**From the spec (§5):**
1. **Do schools accept TierUp's volunteer log?** Your call. Until you confirm, the landing page makes no claim.
2. **Volunteer for some subjects, charge for others?** No, one mode per tutor in v1, as the spec says.
3. **Tips for volunteers?** No, as the spec recommends.
4. **A cap on volunteer bookings?** **Decided 2026-12-01: 1.** A learner can hold at most **one** upcoming free
   (volunteer) session at a time on the independent path, across all volunteers. See §5a.

**Mine:** (2026-12-01: you said "start the build" without changing these, so the build follows the
recommendation in each. Change any of them and I'll adjust.)
- **Q1. Field names.** Keep `payoutAccountRef`, `payoutsEnabled` and `payoutProvider`, and treat
  `payoutsEnabled` as the spec's "charges and payouts enabled" (charges don't apply to our Stripe setup, §0).
  Alternatively, rename to the spec's names.
- **Q2. PayPal.** Remove the enum value and code leftovers, but keep "paypal me" as a flagged chat phrase.
- **Q3. Google for online listing.** Keep it optional, per your earlier decisions (TierUp hosts the Meets). The
  spec's rule would re-add a requirement you removed.
- **Q4. A paid tutor whose Stripe breaks.** Hide them and email them, as today. Don't silently turn them into a
  volunteer.
- **Q5. Volunteer No-show/Problem cases.** In the T&S review queue, with "Count the hours" (source
  `trust_safety`) or "No hours". The spec's source enum has no T&S value; I'd add one, so T&S can fix a learner's
  mistaken "No-show".
- **Q6. Meet attendance.** Build the participant-reading job (§5). If the IDs turn out not to match, ship Meet
  auto-confirm switched off, and rely on learner answers and library check-ins.
- **Q7. Learner "reliability".** Count a learner's late cancellations (under 24h) and no-shows on volunteer
  sessions, and show the count to T&S, with no automatic penalty in v1.
- **Q8. No stored PDFs.** Rebuild the PDF on each download from the export's details. The verify code resolves
  from the stored `VolunteerLogExport` totals, so a verified log can't change later.
- **Q9. Stripe in onboarding step 6.** Show the status line in step 6, and run Stripe onboarding right after
  Finish (today's flow). Running Stripe *inside* the wizard needs the tutor's account and profile created before
  Finish, which is a bigger change. Alternatively, do it inside the wizard as the prototype shows.
- **Q10. Name on the volunteer log and the verify page.** The tutor's full account name (this is a document they
  hand to a counselor). Alternatively, the profile's display name ("Rosa L.").
- **Q11. Rosa's town.** The seed has Silver Spring, MD; the new landing card says Fairfax, VA. The libraries are
  FCPL-only, so I'd move her to Fairfax, VA in the seed to match.

---

## 10. Progress
- 2026-12-01: plan written and reviewed; the free-session cap set to 1.
- **M1 done** (2026-12-01):
  - Migration `20261202015000_volunteer_mode`, with the backfill and a PayPal guard.
  - `quote()`, `isIndependentListed()` / `independentListedWhere()`, setup by mode, `attendanceProves()`.
  - The volunteer booking branch, with the one-free-session cap under the learner's lock.
  - `afterBooking` (the Meet at booking), volunteer hours in `settleIndependentReview` and `autoConfirm`, and
    volunteer cancellation.
  - `setMode()`, and the Stripe-ready flip in `syncPayoutAccount`.
  - Mode-aware request, profile and T&S rows, and the PayPal leftovers removed.
  - Seed: Rosa (now Fairfax, VA) and Sam are volunteers; Rosa has 4 volunteer sessions.
  - Tests: `tests/integration/volunteer.test.ts` (19) and `tests/unit/volunteer.test.ts` (9).
  - Also fixed a date-dependent test (`independent-sessions.test.ts` now pins the clock).
- **M2 done** (2026-12-01):
  - Onboarding step "Paid or volunteer" with the prototype's radio cards, the volunteer note, paid fields and
    a Stripe status line; Stripe itself is set up after Finish (Q9).
  - The service accepts `mode`; volunteers get no rate and no payout choice.
  - The setup page is by mode, with a "Finish Stripe setup" note.
  - Dashboard: the `ModeSwitch`, the volunteer-hours card with "Download log (PDF)", "Free" on booked
    volunteer sessions, "Payments and payouts run through Stripe.", and "Subjects" for volunteers.
  - `volunteer-log.ts` (view, PDF, export, verify), `/api/volunteer-log`, and the public, rate-limited
    `/verify/[code]`.
  - Tests: `tests/integration/volunteer-log.test.ts` (6); the e2e onboarding spec updated for the new step.
- **M3 done** (2026-12-01):
  - Cards and profile: "Free", the "Volunteer" tag, "Subjects", and "Free · Volunteer · 30 or 60 min".
  - Requests show " · Volunteer"; the "Free (volunteers) only" filter; the match reason.
  - Booking panel: the "Free…" note, "Confirm booking", the Meet "when you book", and the cap message.
  - "Pay with · secured by Stripe"; "Free · volunteer tutor" on the booked page; free tags on the session views.
  - The review modal's volunteer note.
  - The `meet-attendance` job (Meet participants matched by Google account ID, migration
    `20261202030000_meet_attendance_synced`), feeding the 80% auto-confirm.
- **M4 done** (2026-12-01):
  - T&S: the Mode column, "Not needed" Stripe payout for volunteers, and volunteer No-show/Problem cases ("Count the
    hours" / "No hours").
  - The learner's late cancellations and no-shows (reliability), and "Free · volunteer" in the session log.
  - Chat filter: more off-platform payment phrases, and the report notes "from a volunteer tutor".
  - Public site copy (§4): landing variant A with Rosa, Pricing, metadata, OG image and the path banner.
  - Tests: isolation of volunteer data (rule 6), the T&S tests, and `tests/e2e/volunteer.spec.ts` (5 flows; the
    onboarding helpers moved to `tests/e2e/onboard.ts`).
  - QA.md › "Paid or volunteer" lists the deliberate differences.

---

# Part 2: switch on volunteers before Stripe payments (planned 2026-12-02, not built)

**Goal:** let independent tutors volunteer on production now, and switch on paid tutoring later, when the Stripe
checklist is done (memory: Stripe enablement to-do). Today one switch, `INDEPENDENT_PATH=on`, turns on the whole
independent path. It also makes the app refuse to start without all four Stripe keys.

## 11. The switch

`INDEPENDENT_PATH` gets a third value. "on" keeps its meaning, so nothing changes for an environment that already
uses it.

| Value | Independent path | Volunteer tutoring | Paid tutoring | Stripe keys needed at start-up |
|---|---|---|---|---|
| `off` (or unset) | hidden | no | no | none |
| `volunteer` | open | yes | no | see Q-A |
| `on` | open | yes | yes | all four (as today) |

In `policies/rules.ts`, `independentPathEnabled()` becomes true for `volunteer` or `on`. A new
`paidTutoringEnabled()` is true only for `on`. Every check that is about money uses the second one. Nothing reads
`process.env.INDEPENDENT_PATH` directly.

## 12. The ID check needs a decision (Q-A)

Volunteers still have to pass an ID check before they're listed (FEATURE_SPEC §1). Today that check is
**Stripe Identity**, which runs on the same Stripe account as payments. There are three options:

1. **Stripe Identity only (recommended).**
   - Needs `STRIPE_SECRET_KEY`, plus `STRIPE_WEBHOOK_SECRET` for the `identity.verification_session.*` events.
   - Stripe Identity must be approved for live use on the account.
   - No Connect setup, no publishable key, and no payment methods.
   - The same ID check carries over unchanged when paid tutoring opens.
2. **Trust & Safety verifies by hand.** No Stripe at all, but there's no safe way to do it without uploads, which
   you ruled out. It would need something new, such as a short video call. Not recommended.
3. **No ID check for volunteers.** This contradicts the spec, and teens meet these tutors. Not recommended.

## 13. What `volunteer` mode does (server rules, enforced even if a page is bypassed)

- **Onboarding:**
  - The "Paid or volunteer" step is replaced by a short "You'll tutor as a volunteer" step (Q-B).
  - The server forces `mode = "volunteer"` and refuses a rate or payout choice.
- **Dashboard:** the Paid/Volunteer switch is hidden, and `setMode("paid")` is refused ("Paid tutoring isn't open
  yet").
- **Listing and booking:**
  - `independentListedWhere()` and `isIndependentListed()` list volunteers only.
  - `quote()` and `startCheckout()` refuse paid.
  - No paid tutors exist on production, but demo or test data could have some.
- **Payment pages and actions:** `/checkout/*`, `/pay/*`, `/dashboard/setup/rate` and `/dashboard/setup/payout`
  return 404. `startPayoutSetup`, the earnings CSV and payouts are refused.
- **Payment jobs:** `payouts` and `expire-checkouts` find nothing to do. They stay registered.
- **Stripe webhook:** still on, for the ID-check events. Connect and payment events are ignored.
- **Never fall back to fake payments in production.** Today `getPayments()` quietly uses the in-memory fake when
  `STRIPE_SECRET_KEY` is missing. In production it will throw instead. This guards every mode.
- **Start-up checks (`env.ts`):**
  - `volunteer` needs `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (Q-A option 1).
  - `on` needs all four keys, as today.
  - `MEET_PROVIDER=google` is already required in production.

## 14. What people see in `volunteer` mode

- **Learners:**
  - Browse shows volunteers only. The price fields and the "Free (volunteers) only" filter are hidden; the cards
    still say "Free".
  - The free-session cap (1 per learner) applies.
  - Under 18, parent consent still applies (the independent path's rule). The parent gets the booking heads-up
    and has nothing to pay.
- **Tutors:** the setup checklist is profile + ID check (+ parent consent under 18). There's no earnings card, only
  the volunteer-hours card.
- **Trust & Safety:** no change. The Mode column shows Volunteer for everyone.
- **Public site** (Q-C): a third landing variant between today's A and B, built from the volunteer handoff's
  copy:
  - The pink card: "Independent path · Free". Body: "No school sign-up needed. Meet online on Google Meet or at a
    public library near you. Volunteer tutors are ID-checked." Buttons: Find a tutor · Become a tutor.
  - Example tutors: Maya (school), Rosa (Volunteer · Free · Online), Priya (school).
  - How it works (independent): "Pick a volunteer tutor"; tutor line: "Verify your ID, then volunteer for free."
  - For parents: "Sessions with volunteer tutors are free" replaces "You approve payments".
  - `/pricing` stays hidden, along with its links (everything is free), and the metadata and OG image say "free".
- **The path switch and banner:** "Independent path · Free volunteer tutors · online on Google Meet or at a public
  library · ID-verified".

## 15. Moving from `volunteer` to `on` later

- Change the variable and redeploy. No migration and no data change.
- Volunteers stay volunteers. The Paid/Volunteer switch appears on their dashboards, and they can then choose paid
  and set up Stripe (the existing `paidRequestedAt` flow).
- Before flipping it: the Stripe checklist (test-mode checks, Connect webhooks, live keys, Vercel Pro).

## 16. Files

- **The switch and start-up checks:** `src/server/policies/rules.ts` (`paidTutoringEnabled`),
  `src/server/env.ts`, `src/server/integrations/payments/index.ts` (no fake in production).
- **Server rules:** `src/server/policies/discoverability.ts`, `src/server/policies/independent.ts`, and the
  services `independent-booking.ts`, `independent-setup.ts`, `onboarding.ts`, `earnings.ts`.
- **Sign-up:** `src/lib/onboarding-steps.ts`, `src/components/onboarding/wizard.tsx`.
- **Dashboard and setup pages:** `src/components/dashboard/independent-dashboard.tsx`, `mode-switch.tsx`,
  `src/app/(app)/dashboard/setup/*`.
- **Payment pages and routes:** `src/app/(app)/checkout/*`, `src/app/pay/[token]`, `src/app/api/earnings/export`,
  `src/app/api/stripe/webhook/route.ts`.
- **Learner pages:** `src/components/discovery/independent-browse.tsx`, `src/app/(app)/find/page.tsx`.
- **Public site:** `src/app/(public)/page.tsx`, `pricing/page.tsx`, `src/components/site/site.tsx`,
  `src/app/opengraph-image.tsx`, `src/lib/active-path.ts`.
- **Tests:**
  - Unit: the flag matrix and the `env.ts` rules per mode.
  - Integration: in `volunteer` mode, paid is refused everywhere (onboarding, `setMode`, `quote`, `startCheckout`,
    payout setup); `getPayments()` throws in production without a key.
  - E2E: a third server project with `INDEPENDENT_PATH=volunteer` (landing copy, a volunteer sign-up and a free
    booking).
- **Docs:** `DEPLOY.md`, `.env.example`, `NEXT-STEPS.md`, and the Stripe to-do memory.

About one milestone of work.

## 17. Questions

- **Q-A. The ID check in volunteer mode:** Stripe Identity only (recommended), a manual check, or none (§12).
- **Q-B. Onboarding in volunteer mode:** replace "Paid or volunteer" with a one-line "You'll tutor as a volunteer.
  Paid tutoring is coming later" (recommended), or skip the step entirely.
- **Q-C. Public copy in volunteer mode:** use the copy in §14 (recommended, adapted from the volunteer handoff), or
  wait for copy from your designer.
- **Q-D. Before minors meet volunteers on production:** the Privacy Policy and Terms drafts aren't approved yet,
  and Trust & Safety needs at least one member. Launch only after both? (Recommended.)
