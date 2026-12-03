# Plan: the independent path without Stripe

Decided 2026-12-02:
- **No Stripe at all on prod.** Paid tutors are paid family to family, outside the app (Venmo, Zelle, cash).
- **Tutors are approved by TierUp's Trust & Safety team by hand**, replacing the Stripe Identity ID check. No ID is shown or uploaded.
- **Payment instructions stay in the app.** The tutor, or their parent if under 18, writes how to pay. The learner's family sees it after booking.

The Stripe code stays in the repo, switched off (`STRIPE_CONNECT` off, `BOOKING_FEE_CENTS` 0), so it can come back later without a rebuild. Nothing is deleted, and there's no database migration.

## M1. Prod no longer needs Stripe

- `src/server/env.ts`: `INDEPENDENT_PATH=on` needs only `DATA_ENCRYPTION_KEY`. The Stripe keys are required only when `STRIPE_CONNECT=on` or `BOOKING_FEE_CENTS` > 0.
- Make sure nothing on the no-Stripe path calls `getPayments()`, which throws in production without a key. That covers signup, setup, booking, the parent pay link at fee 0, cancelling, and the Trust & Safety screens. Wherever one does, skip it when card payments are off.
- `/api/stripe/webhook` returns 404 while card payments are off.
- Tests: the env checks, and a booking flow with no Stripe key.

## M2. "ID check" becomes "Approved by TierUp"

Keep the `idVerificationStatus` field: `pending` means waiting for review, `verified` means approved, `failed` means not approved. Tutors already verified stay approved.

- **Tutor setup** (`/dashboard/setup`, `forms.tsx`): the "ID check" card becomes "TierUp review". There's no button to press; it says *"TierUp's safety team reviews every new tutor, usually within 2 days. We'll email you when you're approved."* The "Back from Stripe Identity" code is removed or skipped.
- **Setup checklist** (`independentSetup()`): the "ID check" step becomes "Approved by TierUp".
- **Trust & Safety** (`/safety`): the "ID checks" tab becomes "New tutors". Remove the Stripe columns and copy. Show what's needed to review: profile, subjects, area, age, parent consent status and offers. The buttons become **Approve** and **Don't approve**.
- **Emails:**
  - New: *"You're approved: learners can now find you"* when Trust & Safety approves.
  - Reworded: the existing "ID check failed" email becomes *"We couldn't approve your profile yet"*, with a link to edit it.
  - New: Trust & Safety gets an email when a tutor finishes setup and is waiting. If the safety-alerts job already covers this, reuse it.
- **Copy** wherever it says "ID-verified", "ID-checked" or "pass an ID check":
  - landing page
  - browse and profile badges
  - tutor cards
  - parent consent page
  - consent and booking emails
  - Settings path descriptions
  - the onboarding wizard

  New wording: "Approved by TierUp". The badge reads **Approved**.

## M3. Hide Stripe from what people see

Most Stripe screens are already hidden by `STRIPE_CONNECT` off. What's still visible gets fixed:

- **Pricing page:** the independent card becomes *"Free with a volunteer, or the tutor's rate, paid family to family (Venmo, Zelle or cash)."* Remove both price breakdowns and the Stripe, refund and service-fee rules. Keep: under 18, a parent approves each paid booking; volunteer sessions are free; free cancellation up to 24 hours before.
- **Booking screen, tutor profile, dashboard:** check that no "Through TierUp / Stripe / card / Apple Pay" text shows while `STRIPE_CONNECT` is off. Gate whatever still does.
- **Settings** path description: drop "paid, ID-verified" and say "volunteer or paid tutors, approved by TierUp…".
- **The OG image and metadata:** check them for Stripe wording.

## M4. Checks

- Unit tests for env and setup, plus the T&S approve/reject flow.
- e2e: an independent tutor signs up, appears in New tutors, gets approved, and is listed. A learner books a volunteer session and a direct-paid session (parent approves at fee 0), with no Stripe key set.
- A copy audit test: with `STRIPE_CONNECT` off, no public or app page contains "Stripe" or "ID-verified".

## After the build: turning it on in prod (Vercel → Production)

1. `DATA_ENCRYPTION_KEY`: run `openssl rand -hex 32` and save a copy in a password manager.
2. `INDEPENDENT_PATH` = `on`
3. Don't set `STRIPE_*`, `STRIPE_CONNECT`, `BOOKING_FEE_CENTS` or `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`. Remove any you already added.
4. Redeploy.
5. Google Cloud → OAuth consent screen → **Publish app**, so any Gmail account can sign in.
6. Add at least one Trust & Safety member at `/admin`. That person now approves every new independent tutor.

## Worth knowing

Without an ID check, TierUp can't confirm that a tutor is who they say they are, or how old they are. Two things still protect learners: Trust & Safety reviews every tutor by hand, and parents approve paid bookings and see the chats. Sessions are also limited to Google Meet and public libraries. An ID check can be added back later; the Stripe Identity code stays in the repo.
