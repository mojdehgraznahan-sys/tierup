# Design brief: TierUp landing page redesign (two paths, teen-first)

## What to design

Redesign TierUp's public **landing page** so it appeals to high-school students and keeps the two ways of using TierUp
clearly separate. Then give the **For schools** and **Pricing** pages a light pass so they match (see the last section).

Deliver:
- The landing page at **375px (phone) and 1280px (desktop)**. Design the phone version first: most teens will see it on a phone.
- Two variants of the landing page:
  - **A. Both paths** (the main design).
  - **B. School path only** (shown while the paid path is switched off): the same page with the Independent card and
    column removed, and no layout gaps where they were.

## What TierUp is

Peer tutoring for high schoolers in the DMV (DC, Maryland, Virginia): students tutor students. There are two separate
paths, and a user picks one (they can add the other later):

| | School path | Independent path |
|---|---|---|
| Who | Students at a school that uses TierUp | Anyone, with or without a school |
| Cost | Free | The tutor sets an hourly rate (from $10/hr). The learner pays when booking |
| Where | **In person at school only**: the library, the learning commons, approved classrooms, at lunch or after school | **Online on Google Meet**, or **in person at a public library** (Fairfax County libraries for now) |
| Tutors | Approved by a teacher for each subject | ID-checked by TierUp. No teacher approval |
| Tutors get | Service hours, signed off by a teacher | Paid to their bank or debit card |
| Who keeps it safe | The school's staff can see chats | TierUp's Trust & Safety team can see chats |
| Colour | Gold | Pink |

These facts must stay true in every line of copy:
- The **school path is never online.** Don't mention Google Meet or online sessions on the school path.
- The **independent path is online *or* at a public library.** Never at someone's home.
- **No sentence describes both paths at once**, except in the "For parents" section, which is clearly about both.
- Independent learners are 13+. Independent tutors are 16+ (under-18s are paid into an account a parent holds).
  Anyone under 18 needs a parent's consent, and on the independent path a parent approves each payment.

## Who it's for

1. **Primary: teens, 14–18.** They come for one of two things: *get unstuck in a class* or *tutor for hours or money*.
   They skim, they're on their phones, and they tune out anything that sounds like a school announcement.
2. **Secondary: parents.** They need reassurance (safety, consent, payments), but further down the page, not at the top.

## Tone

- Talk like a slightly older student, not like a school or a bank. Short sentences. Concrete situations
  ("the night before a test") over abstract benefits ("academic support").
- Lead with what the teen gets. "Teacher-approved" and "service hours" are proof points, not the hook.
- No slang that will date or feel forced. No exclamation marks. No emoji in headlines.

## Page structure (top to bottom)

### 1. Header
Logo (wordmark "TierUp"), then: How it works · For parents · For schools · Pricing · **Log in**.
On phones: the logo and Log in only, with the rest in a menu.

### 2. Hero
- Headline (keep it): **"Learn it from someone who just aced it."**
- Subline: **"Stuck on Algebra II the night before a test? Get help from a student who took it last year, not another lecture."**
- Drop the small "Team Up, TierUp" kicker above the headline; the logo already carries the tagline.
- On a 375px screen the headline must fit in at most three lines, and the top of the two path cards must show on the
  first screen without scrolling.

### 3. "How do you want to TierUp?": the two path cards
Two cards side by side on desktop, stacked on phones. Each card is clearly coloured by its path (gold vs pink) and has its own two buttons:

**Gold card: "Through your school"**
- Tag: "School path · Free"
- Body: "Meet a tutor from your school in the library, at lunch or after school. Free, and every tutor is approved by a teacher."
- Buttons: **Get help** (primary) · **Tutor for service hours** (secondary)
- Small line under the buttons: "Your school not listed? Join the waitlist, or go independent."

**Pink card: "On your own"**
- Tag: "Independent path · Paid"
- Body: "No school sign-up needed. Meet online on Google Meet or at a public library near you. Tutors are ID-checked and set their own rate."
- Buttons: **Find a tutor** (primary) · **Tutor for pay** (secondary)
- Small line: "Tutors from $10/hr."

### 4. A strip of subjects
A single row of subject chips (scrolls sideways on phones): Algebra II · Geometry · Precalculus · Calculus · Biology ·
AP Bio · Chemistry · Physics · Spanish · English · U.S. History. It answers "is there help for *my* class?" at a glance.
The chips are decorative here (no links).

### 5. "See who you'd meet": example tutor cards
Two or three tutor cards, styled exactly like the cards in the app's Browse page (design them so the app can reuse
them): an **initials avatar** (no photos), name, grade and school or town, a one-line headline, subjects, and a tag.
- School card example: "Maya R. · 12th grade · Lincoln HS", headline "I'll make Algebra make sense.", tag "Teacher-approved" (gold).
- Independent card example: "Arun K. · College freshman · Oakton, VA", headline "Physics and calc, explained like a friend would.", "$18/hr", tag "ID-verified" (pink), "Online + library".
- Label the section so it's clear these are examples (for example a small "Example tutors" caption).

### 6. How it works: one column per path
Three short steps per path, gold column and pink column:
- **School:** 1. Pick your school and your classes → 2. Choose a tutor from your school → 3. Meet in the library at lunch or after school
- **Independent:** 1. Tell us what you need help with → 2. Pick a tutor and pay when you book → 3. Meet on Google Meet or at your local library

Tutor side, as a smaller line under each column:
- School: "Tutoring? Get a teacher's OK for each subject and earn service hours."
- Independent: "Tutoring? Verify your ID, set your rate, and get paid after each session."

### 7. For parents
A calm, clearly separate section with its own heading ("For parents"). Four short points:
- **Parent consent** for every student under 18.
- **Public places only:** school spaces, or public libraries and Google Meet. Never someone's home.
- **Someone's watching:** school staff on the school path, TierUp's Trust & Safety team on the independent path.
  Chats filter out phone numbers and social handles, and a Report button is everywhere.
- **You approve payments** for learners under 18 (independent path). Free cancellation up to 24 hours before.

### 8. Footer
For schools · Pricing · Privacy · Terms · Log in.

## Brand system (use these; don't add new colours or fonts)

- Background `#FDFBF7`, surface `#EDE0D9`, text (ink) `#3B2314`, divider = ink at 18% opacity.
- **School / gold ramp:** 100 `#FBF2E7` · 200 `#F5E0C6` · 300 `#ECCB9F` · 500 `#DDA15E` (main) · 700 `#96663A` · 800 `#6B482A`.
- **Independent / pink ramp:** 100 `#FBEEF6` · 200 `#F6D5EA` · 300 `#EEB2D8` · 500 `#D954AA` (main) · 700 `#9B2D75` · 800 `#722156`.
- Neutrals from `#FAF3EF` (100) to `#3B2314` (900); muted body text `#64534A`.
- Fonts: **Archivo** for headings (heavy, tight), **Barlow** for body text.
- Corners: 4px. Cards have a thin border; the signature "blueprint" card has small **+ marks at each corner**. Keep that
  motif: it's TierUp's look.
- Buttons: primary = gold fill with ink text; secondary = outline. On the pink card, the primary button may use the pink ramp.

## Constraints

- **No photos of people, and no stock photography.** TierUp has no profile photos by design. Use initials avatars,
  type, colour and simple shapes or illustrations.
- **No invented numbers, testimonials, ratings or school logos.** The example tutor cards are the only proof, and they're labelled as examples.
- **Accessibility:** body text at least 4.5:1 contrast. The main pink (`#D954AA`) and gold (`#DDA15E`) are too light for
  text on the light background, so use the 700/800 shades for text and keep 500 for fills and accents.
  Every button and chip needs a visible focus style. The two path cards must be told apart by more than colour (their titles and tags do this).
- Buttons on phones are at least 44px tall.
- Copy may be tightened, but keep the facts in the "What TierUp is" table exactly as they are.

## Light pass: For schools and Pricing

- **For schools** (for teachers and administrators; a calmer tone is fine here): headline "Peer tutoring your school
  can trust." Say that sessions happen **in person at school only**, in spaces the school approves, during school
  hours. Remove anything about online sessions. Use the same header, footer, cards and blueprint corners as the landing page.
- **Pricing:** two cards, gold "School path: Free" and pink "Independent path: the tutor's rate". The independent card
  shows an example breakdown for a 60-minute session at $20/hr: price $20.00, service fee $1.50, total $21.50; the tutor
  receives $18.00 after TierUp's 10% fee. Keep the rules as short points: payment is held until the session happens,
  free cancellation up to 24 hours before, and a refund in the first 15 minutes if a first session with a new tutor isn't a fit.
