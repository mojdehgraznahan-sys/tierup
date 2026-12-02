# Feature spec: independent tutors can teach for pay or as volunteers

**In one line:** on the independent path, each tutor chooses to **tutor for pay** (an hourly rate, with Stripe payments and Stripe payouts) or to **volunteer** (free for learners, no Stripe). Volunteers build a **volunteer-hours log** they can download instead of earnings. The school path doesn't change.

This spec adds to the earlier handoffs: the v2 app handoff (two paths and the tutor profile) and the landing handoff. Where they conflict, **this spec wins**.

## Reference files in this package

| File | What it shows |
|---|---|
| `TierUp Prototype.html` | The full clickable prototype, which opens offline. To see the feature: switch Path to **Independent**, then: (1) go through onboarding as a tutor and see step 6, "Paid or volunteer"; (2) as Student, open Find help: Rosa L. and Sam K. are volunteers, and the price filter has "Free (volunteers) only". Book Rosa: there's no payment step. (3) As Tutor, use the **Paid / Volunteer** switch on the dashboard. (4) As Staff, look at the ID checks table's Mode column. |
| `TierUp Wireframes.html` | Round 2, group **05 "Paid or volunteer"**: 2n (the choice step), 2o (the learner side), 2p (the volunteer dashboard). Group 02 also shows payouts with PayPal removed. |
| `index.html`, `index-school-only.html`, `for-schools.html`, `pricing.html` | The public site, updated for volunteers. Responsive and static. |
| `TierUp Landing - Design Board.html` | The public pages at 375px and 1280px side by side. |

## 1. Rules

### Teaching mode
- Every independent tutor profile has `mode`: `paid` or `volunteer`. **One mode per tutor** (not per subject) in v1.
- They choose it in onboarding, in a new step, **"Paid or volunteer"**, which replaces "Rate & payout". Independent tutor steps: Role → Path → Subjects → Your profile → Where & when → **Paid or volunteer** → Consent, then the ID check.
- **Paid:**
  - Hourly rate, minimum $10.
  - The live breakdown: price, TierUp fee 10%, "You receive".
  - **Stripe Connect Express** onboarding ("Set up payouts with Stripe").
  - Payouts to a **bank account or debit card** (instant, 1.5% fee). Payout schedule: weekly / every 2 weeks / monthly.
- **Volunteer:** no rate, no Stripe. Show the note that the log is kept by TierUp, confirmed by learners, and **not teacher-signed**.
- The tutor can **switch modes from the dashboard** at any time. The switch applies to **new bookings only**: booked paid sessions keep their price, and booked volunteer sessions stay free. Keep the tutor's last rate when they switch to volunteer, so switching back pre-fills it.
- Switching to paid needs a Stripe account with charges and payouts enabled. Until then, the tutor stays listed as a volunteer, and the dashboard shows "Finish Stripe setup".

### Listing (discoverability) on the independent path
- **Both modes need:**
  - ID check verified
  - complete profile
  - parent consent (if under 18)
  - not paused
  - Google connected, if they offer online sessions (otherwise they're listed as library-only)
- **Paid also needs:** a Stripe Connect account with `charges_enabled` and `payouts_enabled`.

### Learners
- **Cards and profile:**
  - Volunteers show **"Free"** where paid tutors show the rate, plus an **"ID-verified · Volunteer"** tag.
  - On the profile, "Subjects & rates" becomes "Subjects".
  - The booking box reads "Free · Volunteer · 30 or 60 min".
- **Filter:** Max price gets a **"Free (volunteers) only"** option.
- **Match me:** the reason "Volunteer, so it's free" replaces the rate.
- **Booking a volunteer:**
  - No price breakdown, no payment step, no service fee. The button reads **"Confirm booking"**.
  - The one-time Google Meet is created **when the learner books**. For paid sessions it's still created after payment.
  - Under 18: the **parent is notified**. A parent only approves payments, so there's nothing to approve here.
  - Cancellation: anyone can cancel up to 24h before. Later cancellations count against the learner's reliability, not money.
- **Booking a paid tutor** (unchanged, but now explicitly Stripe):
  - Stripe Payment Element: card, Google Pay, Apple Pay. **No PayPal.**
  - The payment is held until the session is confirmed. Service fee $1.50; platform fee 10%.
- **Confirmation:** "Free · volunteer tutor" tag instead of "Paid".

### After the session (volunteer)
- The learner confirms: It happened / No-show / Problem.
  - **It happened** creates a `VolunteerHourEntry` (minutes = booked length).
  - **No-show** or **Problem** opens a Trust & Safety case. No hours are added.
- No response in 48h: auto-confirm **only if** attendance shows both were there: both checked in at the library, or both joined the Meet for at least 80% of the slot. Otherwise the session stays unconfirmed (no hours).

### Volunteer-hours log
- Dashboard card: total confirmed hours for the school year, and a list of completed sessions marked "Confirmed" or "Waiting for learner".
- **Download log (PDF):**
  - Tutor name and the period.
  - One line per session: date, subject, duration, Online or library, **learner initials only**.
  - Total hours, and a footer: "Issued by TierUp. Confirmed by learners. Not signed by a school."
  - A verification URL or code that anyone can check.
- Never call these "service hours". On the school path, service hours are signed off by teachers.

### Trust & Safety
- ID checks table: add a **Mode** column (Paid / Volunteer). "Stripe payout" shows **"Not needed"** for volunteers.
- Listing status: "Verified · listed" or "Verified · hidden until setup done", using the listing rules above.
- Chat filter: also flag requests for off-platform payment ("venmo", "cash app", "zelle", "pay me directly"), especially from volunteers.

## 2. Data model (changes)

```
IndependentTutor   + mode            enum('paid','volunteer')  default 'paid'
                   + modeChangedAt   datetime
                   (baseRateCents stays; kept while volunteering)
                   stripeAccountId, stripeChargesEnabled, stripePayoutsEnabled   -- replaces payoutProvider / payoutAccountRef
                   payoutMethod      enum('bank','debit_instant')                 -- no PayPal
Session            + pricingMode     enum('free_school','paid','volunteer')       -- fixed at booking time
                   priceCents / serviceFeeCents / platformFeeCents stay NULL for volunteer sessions
                   paymentStatus = 'none' for volunteer sessions
VolunteerHourEntry id, tutorId, sessionId UNIQUE, minutes, source('learner_confirmed'|'auto_attendance'), confirmedAt
VolunteerLogExport id, tutorId, periodStart, periodEnd, totalMinutes, verifyCode UNIQUE, pdfUrl, createdAt
```

Migration: existing independent tutors become `mode = 'paid'`. Existing sessions get `pricingMode` from their path and payment fields.

## 3. Server rules (enforce these; don't trust the UI)
1. The price is calculated **only from the tutor's mode at booking time**. A volunteer booking never creates a PaymentIntent. A paid booking always does.
2. A mode switch never changes the price of booked sessions.
3. A paid tutor can't be booked as paid unless their Stripe account has charges and payouts enabled.
4. Volunteer hours are created only by rules in §1 "After the session", and only once per session (unique `sessionId`).
5. A volunteer log PDF contains learner initials only. The verify code resolves to the total and the period, never to learner names.
6. Data isolation stays: only Trust & Safety sees independent-path data.

## 4. Public site copy changes (see the HTML files)
- **Landing, pink card:**
  - Tag: "Independent path · Free or paid".
  - Body: "…Tutors are ID-checked. Some volunteer for free, others set their own rate."
  - Buttons: Find a tutor · **Become a tutor**.
  - Small line: "Volunteer tutors are free. Paid tutors from $10/hr."
- **Example tutors (variant A):** Maya (school), Arun ($18/hr), **Rosa L. (Volunteer · Free · Online)**. Variant B keeps Maya and Priya.
- **How it works (independent):**
  - Step 2: "Pick a volunteer, or a paid tutor and pay when you book".
  - Tutor line: "…volunteer for free, or set your rate and get paid through Stripe after each session."
- **For parents:** "Sessions with volunteer tutors are free."
- **Pricing, pink card:** "Free, or the tutor's rate". Adds "Payments are processed securely by Stripe" and "Volunteer sessions: nothing to pay, no fees". The $20/hr example is unchanged.
- **Variant B** is now shown while the **independent path** is switched off, since it includes volunteers too.

## 5. Open questions
1. Do the schools you work with accept TierUp's volunteer log for their service requirements? If they do, the landing copy could say so.
2. Should a tutor be able to volunteer for some subjects and charge for others (a later version)?
3. Should volunteers be able to accept optional tips? Recommendation: no, because it blurs the line with paid tutoring.
4. Should there be a cap on how many active volunteer bookings a tutor can hold, to prevent no-show abuse?
