# TierUp public site: landing page, For schools, Pricing

This spec covers TierUp's public marketing pages: a teen-first landing page that keeps the two paths clearly separate, plus matching For schools and Pricing pages. The app itself (onboarding, booking and so on) is covered by the v2 app handoff. Where the product facts below differ from it, **these facts win** (see §7).

## Reference files

| File | Use it for |
|---|---|
| `index.html` | The landing page, **variant A (both paths)**. Responsive: switches between phone and desktop layouts at 760px. **The source of truth for markup, copy and CSS.** |
| `index-school-only.html` | The landing page, **variant B (school path only)**. Shown while the independent (paid) path is switched off. |
| `for-schools.html` | The For schools page. |
| `pricing.html` | The Pricing page. |
| `TierUp Landing - Design Board.html` | Every page side by side at 375px and 1280px. A dashed line on the phone frames marks the bottom of the first screen (375×667). Opens offline. |

All four pages are static HTML with one small menu script, so you can open them in any browser. Every page is self-contained: its CSS is duplicated in each file. When you build, pull that CSS into shared tokens and components instead of copying it.

## 1. Product facts (every line of copy must stay true to these)

| | School path | Independent path |
|---|---|---|
| Who | Students at a school that uses TierUp | Anyone, with or without a school |
| Cost | Free | The tutor sets an hourly rate (**from $10/hr**). The learner pays when booking |
| Where | In person at school only: the library, the learning commons, approved classrooms, at lunch or after school | Online on Google Meet, or in person at a public library (**Fairfax County libraries for now**) |
| Tutors | Approved by a teacher for each subject | ID-checked by TierUp. No teacher approval |
| Tutors get | Service hours, signed off by a teacher | Paid to their **bank or debit card** |
| Who keeps it safe | The school's staff can see chats | TierUp's Trust & Safety team can see chats |
| Color | Gold | Pink |

**Copy rules:**
- The school path is never online. Never mention Google Meet next to the school path.
- The independent path is online or at a public library. Never at someone's home.
- No sentence describes both paths at once, except in the "For parents" section.
- Ages:
  - Independent learners are 13+.
  - Independent tutors are 16+. Under-18 tutors are paid into an account a parent holds.
  - Everyone under 18 needs a parent's consent.
  - On the independent path, a parent approves each payment.
- Tone: like a slightly older student. Short sentences, concrete situations. No exclamation marks, no emoji in headlines, no slang that will date.
- No photos of people and no stock photography: initials avatars only. No invented numbers, testimonials, ratings or school logos. The example tutor cards are the only proof, and they're labelled "Example tutors".

## 2. Brand system

- **Colors:**
  - Base: background `#FDFBF7`, surface `#EDE0D9`, ink `#3B2314`, muted `#64534A`, divider = ink at 18%.
  - Gold (school): 100 `#FBF2E7` · 200 `#F5E0C6` · 300 `#ECCB9F` · 500 `#DDA15E` · 700 `#96663A` · 800 `#6B482A`.
  - Pink (independent): 100 `#FBEEF6` · 200 `#F6D5EA` · 300 `#EEB2D8` · 500 `#D954AA` · 700 `#9B2D75` · 800 `#722156`.
  - Neutrals: `#FAF3EF` (100) to `#3B2314` (900); `#4A3A31` (800) is used for text on the surface color.
  - **Contrast:** gold 500 and pink 500 are fills and accents only, never text. Text uses the 700/800 shades. Primary buttons: gold 500 with ink text; on pink, pink 700 with background-color text.
- **Fonts:**
  - Archivo for headings: weight 800, width (`font-stretch`) 112%, letter-spacing −0.015em.
  - Barlow for body.
  - Barlow Condensed 700 is used **only in the logo wordmark**.
- **Logo:** the **Climber** mark: an ink staircase path with a pink circle on top and a gold circle one step behind. Next to it, "Tier" in ink and "Up" in pink (Barlow Condensed 700), with "TEAM UP, TIERUP" in small spaced capitals underneath. SVG: `viewBox 0 0 64 64`, path `M4 58 H18 V44 H32 V30 H46 V16 H60` (stroke `#3B2314`, width 7), circle (53,6) r5 `#D954AA`, circle (39,20) r5 `#DDA15E`. Size: 34px on phones, 44px on desktop.
- **Shape:**
  - 4px corners.
  - Thin borders.
  - The signature **blueprint card** has small "+" registration marks at its four corners (`.blueprint` with `<i class="corner tl|tr|bl|br">`).
- **Buttons:** at least 44px tall. Primary is a fill; secondary is an outline in the path's 700 shade. Visible focus: a 3px ink outline with a 2px offset.

## 3. Layout

- One markup for every size. The layout switches with a **container query** on `.lp` at 760px. Media queries would work just as well in production.
- **Phone (designed first):**
  - The header shows only the logo, Log in and a Menu button. The menu opens a list of links, with `aria-expanded` kept in sync.
  - The headline fits in at most 3 lines (it takes 2 at 375px).
  - The first path card starts 288px down on a 375×667 screen, well above the fold. Don't regress this.
- **Desktop:** the hero splits into two columns, with three tilted "situation" notes on the right (decorative, `aria-hidden`). The path cards and the How it works columns sit side by side, the example tutors in 3 columns, and the parents list in 2×2.

## 4. Landing page sections (top to bottom)

1. **Header:** logo · How it works · For parents · For schools · Pricing · Log in.
2. **Hero:** "Learn it from someone who just aced it." Subline: "Stuck on Algebra II the night before a test? Get help from a student who took it last year, not another lecture." No kicker above the headline.
3. **"How do you want to TierUp?"**:
   - Gold card "Through your school", tag "School path · Free". Buttons: Get help · Tutor for service hours. Waitlist line underneath.
   - Pink card "On your own", tag "Independent path · Paid". Buttons: Find a tutor · Tutor for pay. "Tutors from $10/hr."
4. **Subject chips:** Algebra II · Geometry · Precalculus · Calculus · Biology · AP Bio · Chemistry · Physics · Spanish · English · U.S. History. Decorative, not links. One row that scrolls sideways on phones, in a focusable region with an `aria-label`.
5. **"See who you'd meet"** with an "Example tutors" caption. Tutor cards:
   - Maya R. (school, Teacher-approved)
   - Arun K. (independent, $18/hr, ID-verified, Online + library)
   - Priya S. (school)
   - **Build this card as the shared `TutorCard` component the app's Browse page uses.**
6. **How it works:** a gold School column and a pink Independent column, three steps each, plus a "Tutoring?" line under each.
7. **For parents:** a separate calm section on the surface color, with 4 points (consent, public places only, someone's watching, you approve payments).
8. **Footer:** logo · For schools · Pricing · Privacy · Terms · Log in.

### Variant B: school path only
B is the landing page while the paid path is switched off.
- **Removed:** the pink path card, Arun's example card, the pink How it works column, and the payments point for parents.
- **The layout closes up:**
  - The gold card spans the full width. On desktop its text and buttons sit side by side.
  - The school column spans the full width, with its steps in a row.
  - The example tutors go to 2 columns.
- **Copy changes:**
  - The waitlist line loses ", or go independent".
  - The parents points become school-only: "At school only…", "Your school's staff can see chats…", "It's free…".
- Drive this from a single server-side flag, `INDEPENDENT_PATH_ENABLED`, not two copies of the page.

## 5. For schools (calmer tone)

- Headline: "Peer tutoring your school can trust."
- In person at school only, in spaces the school approves, during school hours. **Nothing about online sessions.**
- Three blueprint cards:
  - You choose the spaces
  - Teachers approve every tutor
  - Service hours you can sign off
- A "What your staff can see" list.
- A CTA: "Free for your students." with the button "Talk to us".
- On desktop, an "Example" session log card sits beside the hero.

## 6. Pricing

- Two cards: gold "School path: Free" and pink "Independent path: The tutor's rate".
- The pink card shows the example breakdown: 60 minutes at $20/hr gives price $20.00, service fee $1.50, total $21.50. The tutor receives $18.00 after TierUp's 10% fee, paid to their bank or debit card.
- Rules, as short points:
  - Payment is held until the session happens.
  - Free cancellation up to 24 hours before.
  - A refund in the first 15 minutes if a first session with a new tutor isn't a fit.
  - Under 18: a parent approves each payment.
- **Never hard-code prices in the markup.** Calculate the example breakdown from config: service fee 1.50, platform fee 10%, minimum rate 10.
- While `INDEPENDENT_PATH_ENABLED` is off, hide the pink card (and hide the Pricing link, or leave a single school card, whichever the client prefers; listed in §8).

## 7. Changes compared with the v2 app handoff
Update the app to match, or flag these as questions:
- Minimum tutor rate: **$10/hr** (v2 used $15 in examples, with a $10–150 range).
- In-person independent sessions: **Fairfax County public libraries only, for now** (v2 seeded libraries across the DMV).
- Payouts: **bank or debit card**. PayPal is removed.
- Ages: independent learners 13+, independent tutors 16+.
- Example tutor Arun K. is now from **Oakton, VA**.
- The logo is the Climber mark (2b) with a Barlow Condensed wordmark.

## 8. Open questions
1. What should Pricing show while the paid path is off: hide the page, or a single school card?
2. Where do "Join the waitlist" and "Talk to us" go: a form, an email, or a CRM?
3. Self-host the fonts (recommended for privacy and speed) or keep Google Fonts?
4. The analytics events wanted on the path buttons, if any.
