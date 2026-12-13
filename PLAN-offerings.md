# PLAN: offerings for independent tutors: volunteer, paid directly, paid with Stripe (handoff 2026-12-02)

Source: `design_handoff_tierup/offerings/` (copied from `2026-12-02/tierup-offerings-handoff/`). Its `FEATURE_SPEC.md`
is the source of truth and **replaces** the paid-or-volunteer handoff. Copy comes from `TierUp Prototype.html` (Path →
Independent), wireframes round 2 group 05 (2n, 2o, 2p), and the public HTML.

Earlier plans: `PLAN-v2.md` (two paths, the tutor profile, sign-in) and `PLAN-volunteer.md` (the paid-or-volunteer
build in `b1b1d5a`, plus its unbuilt Part 2, "volunteers before Stripe", which this plan supersedes; see §11).

**Status: plan only. No application code until this is reviewed and the questions in §14 are answered.**

---

## 0. Where we start, and where the spec doesn't match this codebase

The paid-or-volunteer feature is already built and on `dev` and `main` (one `mode` per tutor, `pricingMode` per session,
the volunteer log, `/verify`, the free-session cap, T&S volunteer cases). This handoff keeps most of it and changes the
model from **one mode** to **independent offerings**. Production has the independent path switched off, so no real data
is affected.

| Spec says | Our code today | Proposal |
|---|---|---|
| `IndependentTutor` flags | `IndependentTutorProfile.mode` (`paid` / `volunteer`), `paidRequestedAt` | Replace with the four flags (§1). Drop `mode`, `modeChangedAt`, `paidRequestedAt` after the backfill. |
| `stripeStatus` column (`none` / `pending` / `ready`) | `payoutAccountRef` + `payoutsEnabled` | **Derive it** (`stripeStatus(p)`: no account → `none`; account, payouts not enabled → `pending`; enabled → `ready`). A stored copy could drift from the fields it summarises. (Q8) |
| `stripeAccountId`, `chargesEnabled`, `payoutsEnabled` | `payoutAccountRef`, `payoutsEnabled` | Keep ours. Under separate charges and transfers TierUp is the merchant, so a tutor's account never takes charges (same reasoning as `PLAN-volunteer.md` §0). |
| Session `sessionType` + `payMethod` | `TutoringSession.pricingMode` (`free_school` / `paid` / `volunteer`) | Keep the column, renamed to `sessionType`, and add `payMethod` (§1). |
| "Connect PaymentIntent to a `ready` account" | One PaymentIntent on TierUp's account, then a Transfer after confirmation (separate charges and transfers) | Keep. Same money flow, already built and tested. |
| §6: under-18 tutors need a Standard account with a guardian owner | Under 18, the **parent** creates and owns the payout account from their consent link (`startParentPayoutSetup`); it's in the parent's name, so the holder is 18+ | Keep the parent-owned account and don't switch to Standard. This meets Stripe's 18+ rule already. **Confirm with Stripe** that a parent-held recipient account may receive a minor's tutoring pay (1099 goes to the parent). (Q5) |
| Listing: "Online sessions need Google connected" | Google is optional: TierUp's Workspace hosts every Meet (decided 2026-11-27 and 2026-11-30) | Keep Google optional, as with the last handoff. (Q6) |
| `VolunteerLogExport.pdfUrl` | No stored files; the PDF is rebuilt, the export row is the record | Keep (decided for the volunteer build). |
| Payment instructions: "the parent fills them in at the consent step" | Parents have no TierUp login. They act through emailed links (`/consent/<token>`, `/pay/<token>`) | The parent enters them on their **consent-link page** (`/consent/<token>`), which they can reopen any time. The tutor's own wizard step only says "your parent adds these". (Q3) |
| A learner's parent sees the instructions | Under-18 learners' parents approve and pay paid bookings at `/pay/<token>` | Under 18: the instructions show on the parent's `/pay/<token>` page after they pay the $1 fee and tick the acknowledgement, and in their email. 18+ learners have no parent on file: they see them on their own booked page. (Q2) |
| Requests have a type (volunteer / paid) | Requests have no type | The learner picks **Free / Paid / Either** when posting (default Either); tutors see "Free (volunteer)" or "$X"; accepting is refused if the tutor doesn't offer that type. (Q7) |
| The one-free-session cap | Built: 1 upcoming free session per learner | Keep. The spec doesn't mention it, and it still guards against no-shows. |
| Chat filter "keeps blocking" payment handles | Phones, emails and @handles are replaced with "[removed]"; payment words ("venmo", "pay me directly") are only flagged | Also remove payment handles ("venmo @x", "$cashtag", "zelle 555…"), and report as "Payment details shared in chat" (§9). |

## 1. Schema migration

One migration, `offerings`, applied on top of `b1b1d5a`:

```prisma
model IndependentTutorProfile {
  + volunteerOn   Boolean @default(true)
  + paidOn        Boolean @default(false)
  + payDirectOn   Boolean @default(true)    // only meaningful when paidOn
  + payStripeOn   Boolean @default(false)
  - mode, modeChangedAt, paidRequestedAt      // replaced
  // baseRateCents is kept while paid is off, so turning paid back on pre-fills it.
}

enum SessionType { free_school volunteer paid }      // renamed from PricingMode
enum PayMethod   { none stripe direct }
enum FeeStatus   { none pending paid refunded }

model TutoringSession {
  ~ pricingMode → sessionType  SessionType @default(free_school)
  + payMethod          PayMethod @default(none)
  + bookingFeeCents    Int?           // 100 for direct bookings
  + bookingFeeRef      String?        // the $1 PaymentIntent on TierUp's account
  + bookingFeeStatus   FeeStatus @default(none)
  + directAckAt        DateTime?      // "My parent and I understand…" (the payer ticked it)
  + directAckBy        String?        // "learner" (18+) or "parent"
}

model DirectPayInstructions {           // one per tutor
  tutorId       String   @id
  ciphertext    String                 // AES-256-GCM, key DATA_ENCRYPTION_KEY
  setBy         String                 // "parent" (consent link) or "tutor" (18+)
  setByEmail    String
  updatedAt     DateTime @updatedAt
  removedAt     DateTime?              // Trust & Safety removed them
}

model PayInstructionsRead {             // §8 rule 5: every read is logged
  id         String   @id @default(cuid())
  tutorId    String
  sessionId  String?
  reader     String                    // "tutor_parent" | "learner_parent" | "learner" | "trust_safety" | "email"
  readerRef  String                    // consent id, payToken's session, user id
  at         DateTime @default(now())
}

model HelpRequest { + wants  RequestWants @default(either) }   // enum RequestWants { free paid either }
```

**CHECK constraints** (raw SQL in the migration):
`CHECK ("volunteerOn" OR "paidOn")` and `CHECK (NOT "paidOn" OR "payDirectOn" OR "payStripeOn")`.

**Backfill:**
- `mode = 'volunteer'` → `volunteerOn = true, paidOn = false`.
- `mode = 'paid'` → `volunteerOn = false, paidOn = true, payStripeOn = true, payDirectOn = false` (the spec's rule for
  tutors already paid through Stripe).
- `paidRequestedAt` set (a volunteer who asked to go paid) → `volunteerOn = true, paidOn = true, payStripeOn = true,
  payDirectOn = false`.
- Sessions: `sessionType` keeps the old `pricingMode` value; `payMethod = 'stripe'` where it was `paid`, else `none`.
- All tutor data is demo data, so no grace period.

## 2. Pricing: one function, fixed at booking

`priceBooking(tutor, minutes, sessionType, payMethod)` replaces `quote()` in `policies/independent.ts`. It's pure, and
the only source of a session's money fields:

| Case | sessionType / payMethod | priceCents | serviceFee | platformFee | bookingFee | Learner pays |
|---|---|---|---|---|---|---|
| Volunteer | volunteer / none | null | null | null | null | nothing |
| Direct | paid / direct | rate × minutes | null | null | 100 | $1 now (card); the rate to the tutor's family |
| Stripe | paid / stripe | rate × minutes | 150 | 10% | null | rate + $1.50 |

It throws when the tutor doesn't offer that combination right now (§8 rules 1–3):
- volunteer needs `volunteerOn`;
- direct needs `paidOn`, `payDirectOn` and instructions on file (not removed);
- Stripe needs `paidOn`, `payStripeOn` and `stripeStatus = ready`.

`startCheckout()` calls it inside the booking transaction (which already holds the learner and tutor locks) and stores
the result. Nothing writes these fields again, so changing offerings never touches booked sessions.

`BOOKING_FEE_CENTS` joins the fee config (`feeConfig()`), default 100.

## 3. Booking flows

| | Volunteer | Direct | Stripe |
|---|---|---|---|
| Server checks | the free-session cap | `directAck: true` in the request (refused without it) | as today |
| Created as | `confirmed` | `requested` + `bookingFeeStatus = pending`, the slot held | `requested` + payment pending, the slot held (as today) |
| Charge | none | one $1 PaymentIntent on TierUp's account (`createCharge`, no transfer ever) | rate + service fee (as today) |
| Under 18 | parent gets the heads-up email | the **parent** pays the $1 at `/pay/<token>` and ticks the acknowledgement there | the parent pays at `/pay/<token>` (as today) |
| Confirmed when | at booking | the $1 succeeds (`syncPayment`) | the payment succeeds |
| Meet created | at booking | when the $1 succeeds (part of booking) | after payment |
| Instructions | — | sent once confirmed: to the parent (minor) or the learner (18+), by email and on their page | — |
| Unpaid hold | — | released by `expire-checkouts` (as for Stripe) | as today |

The booking panel (§2 learner side): "Session type" shows only when the tutor offers both, default Free; "How you'll
pay" shows only when paid and both ways are available, default Through TierUp. Copy is exact from the prototype.

## 4. After the session, cancellations and refunds

- **It happened:** volunteer → hours (as today); Stripe → released (as today); direct → `completed`, "the payment is
  between your families".
- **No-show / Problem:** volunteer and Stripe as today. Direct → a Trust & Safety case. T&S can confirm the no-show,
  which refunds the $1 (§8 rule 6), or close it. The direct payment itself is never refunded by TierUp, and the T&S
  screen says so.
- **Cancellation:** direct ≥ 24 h ahead refunds the $1 automatically (§8 rule 6); later, it isn't refunded. Stripe
  and volunteer unchanged. The cancellation notes per type are from the prototype.
- **Auto-confirm (48 h):** direct sessions are confirmed like volunteer ones, only when attendance shows both were
  there; there's no money to release.

## 5. Direct-payment instructions: storage and access (§4, §8 rule 5)

- **Stored** encrypted (AES-256-GCM) with a new `DATA_ENCRYPTION_KEY` (32 bytes, required in production once the
  independent path is on). Plain text never goes to logs, chat, the profile or the learner (if a minor).
- **Written by:**
  - Under 18: the tutor's parent, on `/consent/<token>` (shown when the tutor turns on direct payment; the parent gets
    an email asking them to add the instructions).
  - 18+: the tutor, in Settings (Q3).
- **Read by** (one function, `readPayInstructions(reader, tutorId, sessionId?)`, which logs every read):
  - the tutor's parent (their consent page) or the 18+ tutor;
  - the payer of a **confirmed direct booking** with that tutor: the parent (minor learner, via `/pay/<token>`) or the
    18+ learner (their booked page);
  - the booking email (logged as `email`);
  - Trust & Safety (a reveal button, logged).
- **Removed** by Trust & Safety (`removedAt`), which switches direct payment off for new bookings until a parent adds
  new ones. Existing confirmed bookings keep showing a "removed by TierUp" note.
- **Direct bookings need instructions on file.** A tutor with direct on but no instructions isn't offered "Directly"
  to learners, and their dashboard says "Waiting for your parent to add payment instructions".

## 6. Tutor side

- **Onboarding step 6 "How you tutor"** (replaces "Paid or volunteer"): the Volunteer card (ticked), the Paid card
  (rate, "How you get paid": Directly ticked, Stripe optional). With Stripe ticked, a status row: Stripe setup itself
  runs after Finish, as now (Stripe needs the account to exist; `PLAN-volunteer.md` Q9), so the row reads "Start Stripe
  setup · after you finish". (Q9)
- **Consent step** (wizard): unchanged for the tutor, plus a line: "If you're paid directly, your parent adds payment
  instructions from their consent email."
- **Dashboard:** the "You offer" bar and the "Get paid" row (replacing `ModeSwitch`), with the prototype's guard
  messages; the volunteer-hours card; the paid card (Stripe earnings when ready, the dashed "setting up" explainer
  otherwise, and "Paid directly: N sessions this month" with "Edit instructions": a link that emails the parent their
  consent link for minors).
- **Settings service:** `updateTutorOfferings()` replaces `setMode()`, enforcing §8 rule 4; new bookings only.
- **Stripe status:** `account.updated` keeps `payoutsEnabled` in sync (as today). Ready → restricted only hides the
  "Through TierUp" option; it never hides the tutor (§2 "Stripe never affects listing"). Emails: "Stripe setup started"
  to the parent/guardian (minors) and "Stripe approved" to the tutor.
- **Requests:** show "Free (volunteer)" or "$X"; accepting is refused if that offering is off (prototype copy).

## 7. Learner side

- **Cards:** "Free", "$X/hr" or "Free or $X/hr". Badge: "ID-verified · Volunteer", "ID-verified · Volunteer + paid" or
  "ID-verified".
- **Profile:** the booking box "Free or $X/hr · Volunteer or paid · 30 or 60 min"; the list "Paid sessions: how you can
  pay" (💵 Directly, parent to parent, plus a $1 TierUp booking fee · 💳 Through TierUp with Stripe).
- **Filter:** "Free (volunteers) only" shows tutors with volunteering on; a max price shows volunteers plus paid tutors
  at or below it. Match me reasons per type.
- **Booking panel:** §3.
- **Confirmation tags:** "✓ Paid · $X" (Stripe), "Pay directly · $X" + "✓ $1 booking fee paid" (direct), "Free ·
  volunteer tutor".
- **Requests:** the Free / Paid / Either choice when posting (Q7).

## 8. Listing (§5)

`isIndependentListed()` / `independentListedWhere()`: ID verified, profile complete and not hidden, onboarded, parent
consent if under 18, not paused by T&S. **No rate or Stripe condition**, because every tutor has at least one offering
they can be booked for (volunteer needs nothing; direct needs instructions, which only decide whether "Directly" is
offered). A paid-only tutor with Stripe pending and no direct instructions is listed but has no bookable option; the
profile shows "Not taking bookings yet", and browse hides such tutors. (Q10)

## 9. Safety, Trust & Safety, public site

- **Chat filter** (`lib/moderation.ts`): also remove payment handles (Venmo/Cash App `$cashtag`/`@handle` next to a
  payment word, Zelle with a phone or email) and the phrases "pay me directly", "skip the booking (fee)". A hit creates
  one T&S report, "Payment details shared in chat", with the actions: refund the $1 fee, warn, pause the tutor, remove
  the payment instructions.
- **T&S ID checks:** the **Offers** column ("Volunteer", "Volunteer + paid (direct)", "Paid (direct + Stripe)"…), the
  **Stripe (optional)** column (Not used / Setting up / ✓ Ready), Google Meet (Optional), Status. **Session log**
  payment column: "$19.50 · held/released", "Direct $18.00 · $1 fee", "Free · volunteer".
- **Public site** (§9 copy, exact): the landing How it works tutor line and For parents line, and the Pricing pink card
  with two example blocks computed from the fee config (rate 20, 60 min, service fee 1.50, platform fee 10%, booking fee
  1.00). Remove any copy suggesting Stripe is required to tutor for pay, or a teen's own Venmo.

## 10. Tests (one or more per §8 rule)

| Rule | Test |
|---|---|
| 1. Type and method fixed at booking | integration: book each type; change offerings; the booked session is unchanged |
| 2. Charges per type | volunteer: no charge; direct: exactly one $1 charge on TierUp's account and `directAckAt`; Stripe: one charge for rate + fee |
| 3. Refuse when not offered | Stripe with status pending/none, or `payStripeOn` off; direct with `payDirectOn` off or no/removed instructions; volunteer with `volunteerOn` off |
| 4. Settings guards | turning off the last offering, or the last way to get paid while paid is on, is refused; the DB CHECKs back it up |
| 5. Instructions access | the learner (minor) never gets them; the parent of a confirmed direct booking does; anyone else is refused; every read is logged |
| 6. $1 refunds | ≥ 24 h cancellation refunds; < 24 h doesn't; a T&S-confirmed no-show refunds |
| 7. Volunteer hours | as today (existing tests) |
| Listing | Stripe never affects listing; the matrix of flags |
| Chat | a Venmo handle is removed and creates one "Payment details shared in chat" report |
| E2E | the six flows in PROMPTS.md prompt 6, plus the existing volunteer flows rewritten for the new model |

The existing `tests/integration/volunteer.test.ts`, `volunteer-log.test.ts` and `tests/e2e/volunteer.spec.ts` are
rewritten for the offerings model (the `mode` switch tests become offering-toggle tests).

## 11. Switching it on in production (supersedes `PLAN-volunteer.md` Part 2)

The new design removes the need for a "volunteer-only" mode: Stripe Connect is optional per tutor. But every
independent tutor still needs Stripe Identity (the ID check), and direct bookings charge the $1 fee on TierUp's Stripe
account. So:

- `INDEPENDENT_PATH=on` needs `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`
  (payments + Identity) and `DATA_ENCRYPTION_KEY`.
- A new `STRIPE_CONNECT=on` turns on "Through TierUp, with Stripe" (and needs `STRIPE_CONNECT_WEBHOOK_SECRET`). Off,
  tutors can volunteer and be paid directly, and the Stripe option is hidden everywhere (onboarding, dashboard,
  booking, public copy).
- `getPayments()` never falls back to the fake in production.

That lets you launch volunteers + direct payment once the platform Stripe account and Identity are live, and add
Stripe payouts later (Connect setup, Vercel Pro). (Q11)

## 12. Milestones (match PROMPTS.md prompts 2–6)

- **M1 – Data, settings, server rules** (prompt 2): migration (§1) with CHECKs and the backfill;
  `priceBooking()`, `stripeStatus()`, `updateTutorOfferings()`, listing (§8); `startCheckout` per type (§3) and the
  $1 fee; refunds (§4); `DirectPayInstructions` with encryption and `readPayInstructions()` with the read log; env and
  `STRIPE_CONNECT` (§11); seed: Arun volunteer + $18 direct + Stripe ready, Theo $22 direct only, Rosa volunteer, Sam
  volunteer + $15 direct (with parent-entered instructions). Files: `prisma/schema.prisma`, `prisma/seed/index.ts`,
  `src/server/policies/{independent,discoverability,rules}.ts`, `src/server/env.ts`,
  `src/server/integrations/payments/index.ts`, new `src/server/crypto.ts` and `src/server/services/pay-instructions.ts`,
  `src/server/services/{independent-booking,independent-sessions,independent-setup,lifecycle,requests,trust-safety}.ts`.
- **M2 – Tutor side** (prompt 3): step 6, the consent page's instructions form, the dashboard bar and "Get paid" row,
  the paid card, requests, Stripe status emails. Files: `src/components/onboarding/wizard.tsx`,
  `src/lib/{onboarding-steps,validation/onboarding}.ts`, `src/server/services/onboarding.ts`,
  `src/app/consent/[token]/page.tsx`, `src/components/dashboard/{independent-dashboard,mode-switch→offerings-bar}.tsx`,
  `src/app/(app)/dashboard/setup/*`, `src/app/(app)/settings/*` (18+ instructions), `src/server/email/templates.ts`.
- **M3 – Learner side** (prompt 4): cards, profile, filter, Match me, the booking panel for all three, direct
  acknowledgement and the $1 checkout, `/pay/<token>` for direct, confirmation and session pages, after-session per
  type, request type. Files: `src/components/discovery/*`, `src/components/booking/independent-times.tsx`,
  `src/components/checkout/*`, `src/app/(app)/{checkout,booked,sessions,find,tutors}/**`, `src/app/pay/[token]/page.tsx`,
  `src/components/sessions/*`, `src/server/services/{booking,sessions,messaging,profile-page}.ts`.
- **M4 – Safety, T&S, public site** (prompt 5): chat filter and its report actions, T&S Offers/Stripe columns, the
  session log, the instructions reveal/remove, the $1 refund action; landing, Pricing, metadata, OG image. Files:
  `src/lib/moderation.ts`, `src/server/services/{messaging,trust-safety}.ts`, `src/app/(app)/safety/*`,
  `src/app/(public)/*`, `src/components/site/*`, `src/app/opengraph-image.tsx`, `src/lib/active-path.ts`.
- **M5 – E2E and QA** (prompt 6): the six flows; visual QA at 375/1280 into `QA.md`. Also look into the ~15-minute
  dev-server stalls from the last e2e runs before relying on the suite.

## 13. Risks

- **Direct payments with minors.** Money moves between families outside TierUp. The structured field, parent-only
  access, the acknowledgement and T&S tools limit the risk, but it's a policy and legal choice. Worth a check with
  whoever reviews the Terms (the Terms and Privacy drafts aren't approved yet, and would need a section on direct
  payments).
- **Encryption key.** Losing `DATA_ENCRYPTION_KEY` makes stored instructions unreadable (parents re-enter them);
  leaking it exposes them. It belongs in Vercel's encrypted env, never in the repo.
- **Stripe for minors (§6).** Our parent-held account needs Stripe's confirmation before launch (Q5).
- **Rework.** About half of the volunteer build's tutor and booking code changes shape (mode → flags). The volunteer
  log, `/verify`, attendance, T&S cases and the free cap carry over.

## 14. Questions (my recommendation is first in each)

**From the spec (§10):**
1. **The $1 fee: decided 2026-12-02, per session.** It's paid by card through Stripe to TierUp's own account at
   every direct booking, to cover part of TierUp's running costs. Under 18, the parent pays it on `/pay/<token>`
   (the existing parent-pays flow); an 18+ learner pays it themselves.
2. **Parent acknowledgement:** the in-app checkbox, ticked **by the payer** (the parent on `/pay/<token>` for minors,
   the learner if 18+), is enough; no separate email confirmation.
3. **Who edits payment instructions:** the parent only (consent page) for under-18 tutors; the tutor themself if 18+.
4. **Do schools accept TierUp's volunteer log?** Your call; no landing claim until confirmed.
5. **Stripe for under-18 tutors:** keep what we have (the parent creates and owns the payout account), confirm it with
   Stripe, and don't build Standard accounts. Alternative: offer Stripe only to 18+ tutors (minors use direct).

**Mine:**
6. **Google for online listing:** keep it optional (your earlier decision), not the spec's rule.
7. **Request type:** the learner picks Free / Paid / Either when posting (default Either).
8. **`stripeStatus`:** derive it from the Stripe fields instead of storing a column.
9. **Stripe setup in onboarding:** after Finish (as now), not inside step 6.
10. **A paid-only tutor with nothing bookable yet** (Stripe pending, no instructions): listed but hidden from browse
    until bookable, with "Not taking bookings yet" on their profile.
11. **Production switches:** `INDEPENDENT_PATH=on` (volunteer + direct, needs the platform Stripe account, Identity and
    `DATA_ENCRYPTION_KEY`) and a separate `STRIPE_CONNECT=on` for Stripe payouts (§11). This replaces the
    `INDEPENDENT_PATH=volunteer` plan.
12. **The free-session cap (1 per learner):** keep it.
13. **Decided 2026-12-02: deleted.** The volunteer handoff (`design_handoff_tierup/volunteer/` and its copies in `2026-11-30/`) was removed at commit (it is in git history).

## 15. Progress
- 2026-12-02: plan written. The user asked for questions to be asked during the build. Decided so far:
  - Q1: $1 per session, by card to TierUp.
  - Q3: the parent edits the instructions for under-18 tutors; 18+ tutors edit their own.
  - Q6: Google stays optional.
  - Q7: the learner picks Free / Paid / Either.
  - Q11: two switches (`INDEPENDENT_PATH`, `STRIPE_CONNECT`).
  - My calls on the technical questions: Q8, derive `stripeStatus`; Q10, hide unbookable tutors from browse; Q12,
    keep the free-session cap.
  - Q5 (asked at M2): keep the parent-owned Stripe payout account for under-18 tutors; confirm with Stripe before launch.
  - Q2 (asked at M3): the payer's in-app checkbox is enough (no email confirmation).
  - Q13: the volunteer handoff files were deleted at commit (asked 2026-12-02). Q4 is the user's own call.
- **M1 done** (2026-12-02):
  - Migration `20261202200000_offerings`: the offering flags with both CHECK constraints, `sessionType` / `payMethod`,
    the $1 fee fields and `directAckAt`, `DirectPayInstructions` and `PayInstructionsRead`, and `HelpRequest.wants`.
    The backfill runs before `mode` / `pricingMode` are dropped.
  - Rules and services:
    - Pure rules: `priceBooking()`, `bookableOptions()`, `offeringsProblem()`, derived `stripeStatus()`.
    - Listing ignores offerings and Stripe.
    - `startCheckout` handles all three types. A booking that leaves out the type gets what the tutor offers, free
      first. The $1 fee runs through the existing hold / checkout / webhook flow via `bookingFeeRef`.
    - Direct no-shows refund the fee when T&S confirms them; cancelling 24 h+ ahead refunds it.
  - Payment instructions: `pay-instructions.ts`, encrypted (`crypto.ts`), with access rules and a log of every read.
    Only the payer gets them by email.
  - Settings and Stripe: `updateTutorOfferings()` replaces `setMode()`. Requests can be Free / Paid / Either. When
    Stripe stops working, only the Stripe option stops.
  - Production: the `STRIPE_CONNECT` switch, `DATA_ENCRYPTION_KEY`, and no fake payments in production.
  - Seed: Arun, Theo, Rosa, Sam and Maya as in the prototype; Alex ↔ Theo is a direct booking.
  - Tests:
    - `tests/unit/offerings.test.ts` and `tests/integration/offerings.test.ts` (31) cover every §8 rule.
    - The older tests were updated to the new model.
    - `tests/e2e/volunteer.spec.ts` was removed; M5 replaces it with the six handoff flows.
  - The UI got only stopgaps; M2–M4 rebuild it.
  - Checks: 418 vitest tests pass; `tsc` and `eslint` are clean; the e2e database migrates and seeds.
- **M2 done** (2026-12-02):
  - Onboarding step 6 "How you'll tutor", with the prototype's copy: Volunteer ticked by default; Paid with a rate,
    Directly ticked and Stripe optional (shown only with `STRIPE_CONNECT`).
  - The consent page has the parent's payment-instructions form; the parent also owns the Stripe account under 18.
  - Dashboard: the "You offer" bar and "Get paid" row (`offerings-bar.tsx`, with the server's guard messages), the
    volunteer-hours card, and the paid card (Stripe earnings, or the dashed "setting up" explainer, plus "Paid
    directly" and the 18+ instructions form).
  - The setup page shows cards by offering. The request inbox shows Free (volunteer) / $X, and blocks types the
    tutor doesn't offer.
  - Emails: "Stripe setup started" (parent), "Stripe approved" (tutor), and "add payment instructions" (parent).
  - The e2e onboarding helper and spec were updated for the new step.
  - Checks: 421 vitest tests pass; `tsc` and `eslint` are clean.
- **M3 done** (2026-12-02):
  - Cards and profile: "Free" / "$X/hr" / "Free or $X/hr" and the offerings tag (Volunteer, Volunteer + paid).
  - Profile: the booking box "Free or $X/hr · Volunteer or paid", the "Paid sessions: how you can pay" list, and
    "Subjects & rates" only when paid.
  - Request replies show "Free or $X/hr"; the request form has Free / Paid / Either.
  - Booking panel: Session type and How you'll pay (shown only when there's a choice).
    - Free: confirm.
    - Direct: the two rows, the note, the required acknowledgement, "Pay $1.00 booking fee & book" (under 18,
      "Send to my parent to approve").
    - Stripe: as before.
  - Checkout and the parent's `/pay` page: the direct summary ("paid to {Tutor}'s family" plus the $1 fee). On
    `/pay`, the parent ticks the acknowledgement before the fee can be paid, and sees the instructions once paid.
    Test-mode payment works for the fee.
  - The booked page, the session panel, the cancellation notes and the review modal cover direct sessions; an 18+
    learner sees the instructions on their booked page.
  - Checks: 421 vitest tests pass; `tsc` and `eslint` are clean.
- **M4 done** (2026-12-02):
  - Chat filter: removes `$cashtags` and catches "skip the booking (fee)". Payment talk is reported as "Payment
    details shared in chat".
  - T&S:
    - Report actions: refund the $1 fee, remove payment instructions (alongside warn and pause).
    - Direct cases in the review queue: confirm no-show (refunds $1) or close, noting TierUp can't refund the direct
      payment.
    - The session log's payment column: "$X · held/released", "Direct $X · $1 fee", "Free · volunteer".
    - Offers / Stripe (optional) columns.
  - Public site (§9): the landing tutor line and For parents line, the Pricing pink card with both example blocks
    computed from the fee config, the new rules list and the metadata.
  - Copy that implied Stripe is required, or that parents approve "each payment", was updated (wizard, path banner).
  - Checks: 428 vitest tests pass; `tsc` and `eslint` are clean.
- **M5 done** (2026-12-02):
  - `tests/e2e/offerings.spec.ts` covers the six flows from PROMPTS.md prompt 6. Stripe "ready" is set in the
    database, as the webhook would; the payout transfer is covered by the integration tests.
  - The older e2e specs were updated for the new model (Arun now offers free sessions too).
  - Fixed a test-helper bug behind yesterday's "~15-minute stalls": the onboarding helper's `h2` read waited with no
    timeout once the page left `/onboarding`.
  - Fixed a contrast failure: the link in the free-session cap note.
  - Visual check at 1280 and 375 (dashboard, profile, booking panel). Two copy and layout fixes; differences in
    QA.md › Offerings.
  - Checks: 428 vitest tests and 52 Playwright checks pass; `tsc` and `eslint` are clean.
- **No booking fee for now** (decided 2026-12-02, after the commit; the user can't move to Vercel Pro yet):
  - `BOOKING_FEE_CENTS` defaults to 0; setting it to 100 turns the $1 fee back on, with no code change.
  - With no fee, a direct booking makes no charge: an 18+ learner's is confirmed at once (the acknowledgement is
    still required); an under-18 learner's waits for the parent to approve from their link, which confirms it.
    Unapproved holds are released as before.
  - Every fee mention (panel, checkout, pay page, emails, profile, Pricing, landing, dashboard, wizard, T&S) hides
    when the fee is 0.
  - The publishable Stripe key is only required once card payments are on (the fee or `STRIPE_CONNECT`).
  - Tests run with the fee at $1 (vitest and e2e config); new tests cover $0.
