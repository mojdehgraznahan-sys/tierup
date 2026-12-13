# Feature spec: how independent tutors offer sessions and get paid

**In one line:** every independent tutor **starts as a volunteer**. Paid tutoring is an optional add-on, like a summer tutoring job: an hourly rate on the profile, paid **directly between families** (no setup, $1 TierUp booking fee) and/or **through TierUp with Stripe** (optional). The three are independent: Stripe setup never blocks volunteering or direct payment. The school path doesn't change.

This spec adds to the earlier handoffs: the v2 app handoff and the landing handoff. It **replaces** the earlier "paid or volunteer" spec. Where anything conflicts, **this spec wins**.

## Reference files in this package

| File | What it shows |
|---|---|
| `TierUp Prototype.html` | The full clickable prototype, which opens offline. Set Path to **Independent**, then: (1) onboard as a tutor to step 6, **"How you tutor"**: Volunteer is ticked by default; tick Paid to see the rate and the two ways to get paid; try "Start Stripe setup". (2) As Student, browse: Arun is "Free or $18/hr" (volunteer + direct + Stripe), Theo is "$22/hr" (paid only, direct only), Rosa is a volunteer only, and Sam is volunteer + direct. Book Arun to see **Session type** and **How you'll pay**. (3) As Tutor, try the dashboard's switches. (4) As Staff, see the ID checks table. |
| `TierUp Wireframes.html` | Round 2, group **05**: 2n (the "How you tutor" step), 2o (booking with a direct payment, and its confirmation), 2p (the dashboard switches). |
| `index.html`, `index-school-only.html`, `for-schools.html`, `pricing.html` | The public pages, responsive static HTML, updated copy. |
| `TierUp Landing - Design Board.html` | The public pages at 375px and 1280px side by side. |

## 1. The three offerings

| | Volunteer | Paid · directly | Paid · through TierUp (Stripe) |
|---|---|---|---|
| Default | **On** for every independent tutor | Off; part of "Paid tutoring" | Off; optional |
| Tutor setup | None | Set an hourly rate (min $10). The **tutor's parent** enters payment instructions | A rate, plus a Stripe connected account. **Under 18, a parent or guardian must own the account** (see §6) |
| Learner pays | Nothing | The rate, **directly to the tutor's family** (Venmo, Zelle, cash), plus a **$1 TierUp booking fee** by card at booking | Rate + $1.50 service fee, by card through Stripe, held until the session is confirmed |
| Tutor receives | A volunteer-hours log | The full rate, from the other family | Rate minus TierUp's 10%, paid out through Stripe |
| TierUp handles refunds | n/a | **No** (only the $1 fee) | Yes |
| Blocks others? | — | Never | **Never.** While Stripe is pending, the tutor stays bookable as a volunteer and/or for direct payment |

**Rules:**
- **At least one offering is on.** A tutor can't turn off their last remaining one; the hint says to pause the profile instead.
- If Paid is on, **at least one way to get paid** (Direct, Stripe or both) is on.
- One hourly rate applies to both ways of paying.
- **Changes apply to new bookings only.** A booked session keeps its type and price.
- Stripe statuses: `none`, `pending` ("⏳ Setting up") and `ready`. The Stripe payment option appears to learners **only when the status is `ready`** and the tutor has Stripe switched on.

## 2. Tutor experience

- **Onboarding, step 6 "How you tutor"** (replaces "Rate & payout" / "Paid or volunteer"). Independent tutor steps: Role → Path → Subjects → Your profile → Where & when → **How you tutor** → Consent, then the ID check.
  - Checkbox card: **Volunteer tutoring**, "on by default", with the log note (kept by TierUp, confirmed by learners, not teacher-signed).
  - Checkbox card: **Paid tutoring**, optional. When ticked:
    - Hourly rate input.
    - "How you get paid (pick one or both)": **Directly, parent to parent** (ticked by default) and **Through TierUp, with Stripe (optional)**.
    - When Stripe is ticked, a status row with "Start Stripe setup". It moves to pending and onboarding continues.
  - Validation: at least one offering is on, and at least one way to get paid if Paid is on.
- **Consent step:** if the tutor uses direct payment, the tutor's **parent** fills in "Payment instructions for direct payments". Helper text: shared only with a learner's parent after a paid booking, never on the profile or in chat.
- **Profile preview:** "Free", "$25/hr" or "Free or $25/hr", with the badge "ID check pending · Volunteer" or "· Volunteer + paid".
- **Dashboard:**
  - A "You offer" bar with checkboxes: Volunteer sessions (free), Paid sessions · $X/hr, and Edit rate.
  - When Paid is on, a "Get paid" row: Directly, Through TierUp (Stripe), the Stripe status tag, and "Start / finish Stripe setup".
  - The volunteer-hours card (total, completed sessions with Confirmed / Waiting for learner, and Download log (PDF)).
  - The paid card:
    - Stripe earnings, held amount and next payout when Stripe is ready; a dashed "setting up" explainer when it isn't.
    - "Paid directly": the number of direct sessions this month, and a link to edit the payment instructions (the parent's account).
- **Requests:** each has a type, volunteer (Free) or paid ($X). Accepting a free request while volunteering is off, or a paid one while paid is off, is blocked with a hint.

## 3. Learner experience

- **Cards:** the price shows "Free", "$X/hr" or "**Free or $X/hr**". Badge: "ID-verified · Volunteer", "· Volunteer + paid", or "ID-verified".
- **Profile:**
  - The booking box: "Free or $X/hr · Volunteer or paid · 30 or 60 min".
  - A **"Paid sessions: how you can pay"** list (💵 Directly, parent to parent, plus a $1 TierUp booking fee · 💳 Through TierUp with Stripe).
- **Filter:** "Free (volunteers) only" shows tutors with volunteering on. A max price shows volunteers, plus paid tutors at or below that price.
- **Booking:**
  1. **Session type** (only if the tutor offers both): Free (volunteer) / Paid · $X/hr. The default is Free.
  2. **How you'll pay** (only if paid and both ways are available): Through TierUp / Directly. The default is Through TierUp.
  - **Volunteer:** no price. "Confirm booking". The Meet link is created when you book.
  - **Direct:**
    - Rows: "60 min × $X/hr, paid to {Tutor}'s family" and "TierUp booking fee (card, now) $1.00".
    - Note: "You'll pay {Tutor}'s family directly… their payment instructions go to your parent after you book. TierUp doesn't handle or refund direct payments."
    - A **required** checkbox: "My parent and I understand this payment is between our families."
    - Booking-fee card select. Button: **"Pay $1.00 booking fee & book"**. The Meet link is created at booking.
    - Under 18: the parent approves the booking and receives the payment instructions.
  - **Stripe:** the price breakdown and the Stripe Payment Element (card, Google Pay, Apple Pay). Button "Pay $X & book". The Meet link is created **after payment**.
  - Cancellation note, by type: Stripe "…Stripe holds your payment…"; Direct "Free cancellation up to 24h before, and the $1 booking fee is refunded. TierUp doesn't handle the direct payment."; Volunteer "Free cancellation up to 24h before."
- **Confirmation:** tags "✓ Paid · $X" (Stripe), "Pay directly · $X" + "✓ $1 booking fee paid" (Direct), or "Free · volunteer tutor". The direct note says the instructions went to the parent.
- **After the session:** It happened / No-show / Problem.
  - Volunteer: adds to the tutor's volunteer log.
  - Stripe: releases the payout.
  - Direct: marks the session done ("the payment is between your families").
  - No-show / Problem on a direct session: a Trust & Safety case, and the $1 fee is refunded for a confirmed no-show.

## 4. Safety rules for direct payment

1. Payment instructions are **a structured field owned by the tutor's parent**. They're shown **only to the booking learner's parent**, after the booking is confirmed (email and the parent's view). Never to the learner, never on the profile, and never in chat.
2. The chat filter **keeps blocking** payment handles and phrases (Venmo/Zelle/Cash App handles, "pay me directly", "skip the booking"). Doing so creates a Trust & Safety report ("Payment details shared in chat"). The structured field is the only allowed route.
3. Sessions stay on the platform: booking, Meet or library check-in, confirmation and reports work exactly as before.
4. The money goes parent to parent, never teen to teen. Venmo Teen Accounts can't receive payments for goods and services, so copy shouldn't suggest a teen's own Venmo.
5. Trust & Safety can refund the $1 fee, warn, pause the tutor, or remove the payment instructions. It can't refund the direct payment, and the UI says so.

## 5. Trust & Safety

- ID checks table: **Offers** column (Volunteer / Volunteer + paid (direct) / Paid (direct + Stripe)…), **Stripe (optional)** column (Not used / Setting up / ✓ Ready), Google Meet and Status.
- Listing: a verified tutor is listed **right away**. Online sessions need Google connected; otherwise they're listed for library sessions only. **Stripe never affects listing.**
- The session log's payment column: "$19.50 · held/released" (Stripe), "Direct $18.00 · $1 fee", or "Free · volunteer".

## 6. Stripe facts that shape this design
- **Express and Custom Connect accounts require the account holder to be 18 or older.** Standard accounts allow 13+, but a legal guardian must become the account owner before the account can take charges or pay out (Stripe support: "Age requirement to create a Stripe account").
- So for under-18 tutors, plan **Standard connected accounts with the guardian as owner**, or the guardian's own account. Express works for 18+ tutors. Confirm this with Stripe before building.
- The **$1 booking fee** for direct bookings is charged on **TierUp's own Stripe account** (a normal PaymentIntent, no Connect). It never needs the tutor's Stripe.

## 7. Data model (changes)

```
IndependentTutor   + volunteerOn      bool  default true
                   + paidOn           bool  default false
                   + payDirectOn      bool  default true   (only meaningful when paidOn)
                   + payStripeOn      bool  default false
                   + stripeStatus     enum('none','pending','ready')  default 'none'
                   baseRateCents (kept when paid is off)
                   stripeAccountId, chargesEnabled, payoutsEnabled  (stripeStatus='ready' ⇔ both enabled)
                   CHECK (volunteerOn OR paidOn); CHECK (NOT paidOn OR payDirectOn OR payStripeOn)
DirectPayInstructions  tutorId UNIQUE, text (encrypted), setByParentId, updatedAt
Session            + sessionType   enum('free_school','volunteer','paid')
                   + payMethod     enum('none','stripe','direct')
                   + rateCentsAtBooking, priceCents, serviceFeeCents, platformFeeCents   (stripe)
                   + bookingFeeCents (100 for direct), bookingFeePaymentRef, bookingFeeStatus
                   + directAckAt   datetime  (learner + parent acknowledgement)
VolunteerHourEntry id, tutorId, sessionId UNIQUE, minutes, source, confirmedAt
VolunteerLogExport id, tutorId, periodStart, periodEnd, totalMinutes, verifyCode UNIQUE, pdfUrl
```

Migration: existing independent tutors get `volunteerOn=false, paidOn=true, payStripeOn=true, payDirectOn=false` if they're already paid through Stripe; everyone else gets the defaults.

## 8. Server rules (enforce these; don't trust the UI)
1. The session type and payment method are **fixed at booking time**, from the tutor's settings at that moment.
2. Volunteer booking: no PaymentIntent. Direct booking: exactly one $1 PaymentIntent on TierUp's account, plus `directAckAt`. Stripe booking: a Connect PaymentIntent to a `ready` account only.
3. Reject a Stripe booking if the tutor's `stripeStatus != 'ready'` or `payStripeOn` is false. Reject a direct booking if `payDirectOn` is false or no payment instructions exist.
4. Reject settings changes that would turn off every offering, or every way to get paid while paid is on.
5. Payment instructions are readable only by the tutor's parent and by parents of learners with a confirmed direct booking with that tutor. Every read is logged.
6. The $1 fee is refunded automatically on a cancellation 24h or more ahead, and on a confirmed no-show.
7. Volunteer hours are created only on learner confirmation, or auto-confirmation backed by attendance, once per session.

## 9. Public site copy (see the HTML files)
- **Landing, How it works (independent):** the tutor line reads "Tutoring? Verify your ID and start as a volunteer. Want a summer tutoring job? Add an hourly rate, paid directly or through Stripe."
- **For parents:** "…a parent approves each paid booking for learners under 18. Paid tutors are paid through TierUp, or directly between families with a $1 TierUp booking fee. Sessions with volunteer tutors are free."
- **Pricing, pink card:** two example blocks:
  - Through TierUp: $20 + $1.50 = $21.50; the tutor receives $18.00 via Stripe.
  - Directly: $20 to the tutor's family + a $1 booking fee.
  - Rules: Stripe holds payment; free cancellation 24h before (and the $1 is refunded); the 15-minute first-session refund through TierUp; a parent approves each paid booking; volunteer sessions cost nothing.

## 10. Open questions
1. Is the $1 fee **per session**, or per first booking with a tutor? This spec assumes per session.
2. Should the direct-payment acknowledgement go to the parent by email for a separate confirmation, or is the in-app checkbox enough?
3. Who can edit payment instructions: the parent only, or the tutor with parent approval?
4. Do your schools accept TierUp's volunteer log for service requirements? If they do, the landing copy could say so.
5. Will you use Stripe Standard accounts with guardians for under-18 tutors, or only offer Stripe to tutors who are 18 or older?
