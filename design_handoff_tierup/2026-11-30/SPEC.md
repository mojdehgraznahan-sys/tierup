# TierUp: Two Paths and the Tutor Profile, spec

This spec covers three changes to TierUp:

1. **Two paths.** Every user picks a path: **School** or **Independent**.
2. **A new onboarding step** where tutors **create their own profile**.
3. **Where sessions happen.** School sessions are **in person at school only**. Independent sessions are **online (Google Meet) or in person at a public library**.

Where this spec conflicts with the earlier handoff (`README.md`, `SCREENS.md`, `USER_JOURNEYS.md`, `BACKEND.md`), **this spec wins**.

Reference files in this package:
- `TierUp Prototype.html` is the clickable prototype, and the **source of truth for UI and behavior**. Open it in a browser; it works offline. Use the **Path** switch (School / Independent) and the **Role** switch (Student / Tutor / Staff) in the header. The dark strip at the top is only for jumping between screens in the prototype; don't build it.
- `TierUp Wireframes.html` holds low-fidelity options with IDs. Round 1 (1a–1ag) is the school path, and 1ae–1ag are the profile step. Round 2 (2a–2m) is the independent path. Use the wireframes for mobile layouts and alternatives. Where they differ from the prototype, the prototype wins.

---

## 1. The two paths

| | School path | Independent path |
|---|---|---|
| Who | Students at a participating school | Anyone, at any school or none |
| Tutor vetting | A teacher approves **each subject** | **ID check**. No teacher approval |
| Cost | Free | The tutor sets an hourly rate. The learner pays at booking |
| Tutor reward | **Service hours**, signed off by a teacher | **Money**, paid out to bank, PayPal or debit card |
| Where | **In person at school only**, in approved spaces (library, learning commons, approved classrooms), during school hours | **Online (Google Meet)** or **in person at a public library** |
| Who can match | Learner and tutor at the **same school** | Any learner with any independent tutor |
| Oversight | That school's staff | TierUp **Trust & Safety** team |
| Chat notice | "School staff can view this chat" | "TierUp's safety team can view this chat" |
| Brand color | Gold (`#DDA15E` ramp, `tag-accent`) | Pink (`#D954AA` ramp, `tag-accent-2`) |

- A user picks a path in onboarding, and can add the other path later in Settings. Each user + role + path is its own profile. Maya can tutor for hours at school and also tutor for pay.
- The app shows one path at a time. A **Path** switch sits in the header, with a thin banner under it that says which path is active (see the prototype). Every list, search, session, request and dashboard is filtered to the active path.
- Data never crosses paths. School staff never see independent data, and Trust & Safety never sees school data.

## 2. Onboarding

The steps depend on role and path:

| Role · Path | Steps |
|---|---|
| Learner · School | Role → Path → School → Subjects → Availability → Consent |
| Tutor · School | Role → Path → School → Subjects → **Your profile** → Availability → Consent (then teacher approval runs) |
| Learner · Independent | Role → Path → Subjects → Where & when → Consent |
| Tutor · Independent | Role → Path → Subjects → **Your profile** → Where & when → Rate & payout → Consent (then the ID check) |

- **Path step:** two radio cards, with copy that changes by role (see the prototype and 2a/2b).
- **School step:** the existing DMV school dropdown. "My school isn't listed" puts the school on a waitlist and suggests the independent path.
- **Availability (school):** Before school / Lunch / After school, and the preferred school space. A note says sessions are in person at school only.
- **Where & when (independent):**
  - How you meet: Online / In person / Both.
  - Online: tutors connect their Google account.
  - In person: pick from a list of approved public libraries (multi-select). Note: "Only public places with staff around. Never at someone's home."
  - Usual times: After school / Evenings / Weekends.
- **Rate & payout (independent tutors):**
  - Hourly rate (USD, $10–150), with a live breakdown: 60-min price, TierUp fee (10%), "You receive".
  - Payout method: bank, PayPal, or instant debit card (1.5% fee). Payout schedule.
  - Under 18: payouts go to an account a parent holds.
- **Consent:** parent email and session summaries. The copy differs by role and path. Independent learners also get "My parent approves each payment".

## 3. Tutor profile (new step, both paths)

**Fields:**
- Photo (required for listing)
- Display name
- School-path location: grade and school (prefilled, read-only school)
- Independent-path location: city or area
- Headline (max 70 characters, required)
- About (required, 40–600 characters)
- "How you teach" chips (at least 1): Step by step, Uses your homework, Practice problems, Practice quizzes, Visual / diagrams, Test prep, Patient with beginners
- Optional 30-second intro video

**Live preview:** shows exactly the browse card learners will see.
- School: "Teacher approval pending" (gold).
- Independent: the rate, plus "ID check pending" (pink).

**Where it appears:**
- In onboarding, the button is "Save profile & continue".
- On the dashboard, "Edit profile" reopens the same builder and "View my profile" opens the public page.
- Optional: a profile-strength meter on the dashboard (1ag).
- Teachers can open the profile from the approval queue before approving. Independent profiles are reviewed with the ID check.

**Moderation:**
- Photos and text go through an automatic check: no phone numbers, social handles or emails.
- Profile edits stay live, but a report can hide a profile.

**Public profile page:**
- Headline, About, How I teach, Subjects (with rate on the independent path), and **Where we'll meet** (school spaces, or 💻 Google Meet + 📍 libraries).
- Reviews, plus a booking box: "Free · 45 min · in person at Lincoln HS", or "$X/hr · 30 or 60 min".

## 4. Find and book

**School path**
- Browse filters: Subject, When (Lunch / After school). Info text lists the approved school spaces.
- Only approved, unpaused tutors from the **learner's own school** with parent consent.
- Booking grid uses school hours only (Lunch, 3:30, 4:30). Pick a **school space** from the tutor's approved spaces.
- 45 min, free. Button: "Confirm booking". The parent is notified.
- Confirmation: "Meet at {space} · Lincoln HS", check in when you arrive.

**Independent path**
- Browse filters: Subject, How you meet (Online / At a library), Max price.
- Cards show the rate, an "ID-verified" tag, the rating, and the format ("Online + library", "Online only", "Library only").
- Booking grid uses afternoons and evenings (4:30, 7:00, 8:00).
  - Length: 30 or 60 min.
  - How you'll meet: Online or Library. Disable whichever the tutor doesn't offer.
  - Library: pick one of the tutor's libraries.
  - A price breakdown, "Pay with", and the button "Pay $X & book".
  - The parent approves the payment if the learner is under 18.
- Confirmation:
  - Online: "One-time Google Meet created" (created only **after payment**).
  - Library: "Meet at {library}", with Directions and check-in.
  - Both: "Paid $X" tag and Receipt.

**Both paths**
- Post a request: on the independent path the learner also picks Online / Library / Either. Responses show the tutor's rate.
- Match me: reasons depend on the path. School: overlap, the approving teacher, the school space. Independent: overlap, rate, online or library.

## 5. Sessions, check-in and confirmation

- **In-person check-in** (school spaces and libraries):
  - Each person taps "I'm here: check in". Check-in opens 15 min before start.
  - Store both check-in times. On the independent path, the parent can see check-ins.
  - If one side doesn't check in within 15 min of start, prompt the other side and flag a possible no-show.
- **Online:** a single-use Google Meet with restricted access. Join opens 10 min before start and the link expires at the end. Log join and leave times where the API allows. Never reuse a link.
- **After the session:** the learner opens "Confirm it happened & review": It happened / No-show / Problem, then stars, tags and a comment.
  - **School:** "It happened" sends the tutor's hours (`durationMin/60`) to the teacher for sign-off. Check-ins back up the sign-off.
  - **Independent:** "It happened" (or 48h with no answer) releases the payment. No-show or Problem holds the payout and opens a Trust & Safety review.

## 6. Dashboards and staff

- **Tutor dashboard, school path:**
  - Service hours card: total / 40 goal, a progress bar, hours pending teacher sign-off, Export log.
  - Completed sessions with a checkbox to log hours.
  - Upcoming sessions at school, with Check in.
  - Requests list, in person at school.
- **Tutor dashboard, independent path:**
  - Earnings this month, the amount held until learners confirm, and the next payout with its destination.
  - "Rate: $X/hr · Edit".
  - Completed sessions with Paid out / Held.
  - Upcoming sessions with Join Meet or Check in, and a price tag.
  - Requests with prices.
- **Both dashboards:** "View my profile" and "Edit profile".
- **School staff** (scoped to one school):
  - Tutor approvals, with a Profile column. Approve stays disabled until the parent consents.
  - Service hours.
  - Reports.
  - Session log, with the school space and check-ins.
- **Trust & Safety** (platform-wide, independent only):
  - ID checks: tutor, area, rate, payout set, Google connected, status. Verify / Reject.
  - Reports, for example "asked to pay outside TierUp", with actions Dismiss / Warn / Pause / Refund learner.
  - Session log, with Meet link or library, and payment status.

## 7. Data model (changes)

```
PathProfile        id, userId, role(learner|tutor), path(school|independent), status, createdAt   UNIQUE(userId, role, path)
TutorProfile       id, pathProfileId, displayName, photoUrl, headline(≤70), bio, teachingStyles[], introVideoUrl?,
                   locationText, completeness(0-100), updatedAt
School             + approvedSpaces[] (already exists), schoolHours
SchoolSpace        id, schoolId, name, active                       -- or keep it as an array on School
PublicPlace        id, name, kind(library), address, city, state, lat, lng, active   -- curated list, admin-managed
TutorPlace         tutorProfileId, publicPlaceId                    -- the independent tutor's libraries
IndependentTutor   pathProfileId, baseRateCents, idStatus(pending|verified|rejected), idRef, payoutProvider, payoutAccountRef,
                   payoutSchedule, googleConnected, googleEmail, googleTokenRef(encrypted), formats[](online|in_person)
TutorSubjectRate   pathProfileId, subjectId, rateCents
TutorSubject       (school path only) unchanged: per-subject teacher approval
User.schoolId      nullable
Session            + path, + location kind (school_space|public_place|online), schoolSpaceId?, publicPlaceId?,
                   + learnerCheckInAt?, tutorCheckInAt?, + happened(yes|no_show|problem)?, + rateCentsAtBooking?, priceCents?,
                   serviceFeeCents?, platformFeeCents?, paymentStatus(none|pending_parent|held|released|refunded|disputed), paymentRef?
Payout             id, pathProfileId, periodStart, periodEnd, amountCents, status, providerRef, paidAt
Role               + trust_safety (platform-level)
```

## 8. Rules to enforce on the server

1. **School sessions:**
   - The location must be one of the school's approved spaces.
   - The time must be within school hours.
   - Learner and tutor must be at the same school.
   - No online format.
2. **School discoverability:** a tutor is listed only if:
   - the TutorSubject is approved
   - parent consent is approved
   - the tutor isn't paused
   - their **profile is complete**
3. **Independent sessions:** format is `online` or `in_person`. In person requires a `PublicPlace` the tutor lists. Never a private address.
4. **Independent discoverability:** a tutor is listed only if:
   - the ID check is verified
   - a payout method is set
   - the profile is complete
   - parent consent is approved (if under 18)
   - the tutor isn't paused
   - for online: Google is connected (otherwise they're listed as library-only)
5. **Meet links:** created only after payment succeeds, single-use, never reused. A reschedule creates a new Meet.
6. **Price:** `rate × minutes/60` plus a service fee (default $1.50). Platform fee 10%. Store the rate and every amount on the Session at booking. A rate change affects new bookings only.
7. **Cancellations:** free cancellation up to 24h before (full refund). A refund is allowed in the first 15 min of a first session with a new tutor. If the tutor cancels, it's always a full refund.
8. **Service hours:** school path only. Hours are logged only for sessions the learner confirmed, or where both students checked in.
9. **Data isolation:** school staff see only their school's school-path data. Trust & Safety sees only independent-path data.

## 9. Placeholders to confirm with the client

- The fee amounts and rate limits.
- The minimum age for paid tutoring.
- PayPal payouts: through Stripe, or the PayPal API directly?
- Which public libraries go on the launch list.
- Who owns the Meet events: the tutor's own Google account, or a TierUp Workspace?
- Whether school tutors may also take paid sessions with students at their own school.
- Tax forms for tutors who earn above the reporting threshold.
