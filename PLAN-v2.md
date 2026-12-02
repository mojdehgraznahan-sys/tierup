# PLAN: handoff v2 (2026-11-30): two paths, the tutor profile, where sessions happen

Sources, both in `design_handoff_tierup/2026-11-30/`:
- **App handoff v2** (`SPEC.md`, `TierUp Prototype.html`, `TierUp Wireframes.html`, `PROMPTS.md`): the two paths in the
  app and the tutor profile. SPEC.md wins over the older handoff docs; the prototype wins over the wireframes.
- **Public site handoff** (`tierup-landing-handoff/`: `SPEC.md`, `PROMPTS.md`, `index.html`, `index-school-only.html`,
  `for-schools.html`, `pricing.html`, the Design Board): the landing page, For schools and Pricing. Its §1 product
  facts win over the app handoff where they differ (§5a below). Its HTML is the source of truth for markup, copy and CSS.

This is a **migration plan, not a fresh build**. Phases 1–7 of the 11-27 handoff (independent path, Stripe, Meet,
payouts, Trust & Safety) are already on `dev` behind `INDEPENDENT_PATH`. The decisions from 2026-11-27 still apply
(TierUp's Workspace owns Meets, Stripe Connect Express with separate charges and transfers, no PayPal at launch,
16+ tutors, 10% / $1.50 fees, $10–150 rates, no paid sessions with students at your own school).

---

## 1. What changes, by path

### Both paths
- **A global active path.** Today the path is chosen per page (`/find?path=`, `/dashboard?view=`). V2 adds a
  **Path switch in the header** and a thin **banner** under it (gold for School, pink for Independent). Every list,
  search, session, request and dashboard follows the active path.
- **Tutor profile step (new).** It covers the display name, location line, headline (≤70), About (40–600) and
  "How you teach" chips (at least 1). A **live preview** reuses the real browse card. **No photo and no intro video**
  (decided 2026-11-30, to avoid liability for user uploads). Cards and profiles show an initials avatar, coloured by path,
  where the prototype has a photo.
  The step sits in onboarding ("Save profile & continue"). On the dashboard, "Edit profile" reopens it and
  "View my profile" opens the public page. An optional profile-strength meter (1ag).
- **Discoverability requires a complete profile** on both paths.
- **The public profile page** gets new sections: Headline, About, How I teach, Subjects (with rates), and
  **Where we'll meet**. The booking box changes by path.
- **In-person check-in (new)** at school spaces and libraries: "I'm here: check in" opens 15 min before start, and
  both times are stored. If only one side checks in by 15 min after start, the other side gets a nudge and the
  session is flagged as a possible no-show.
- **Onboarding step lists** change for all four role × path combinations (§2 of the spec).

### School path
- **In person at school only**, in the school's approved spaces, during school hours, with both students at the
  same school. **No online format.** This is the biggest behavior change: today school sessions can be online, with
  a Meet, transcripts and AI summaries, and cross-school online sessions exist behind `CROSS_SCHOOL`. See Q1.
- Availability adds the **preferred school space** and the "in person at school only" note.
- Booking picks a **school space** from the tutor's approved spaces. Confirmation reads "Meet at {space} · {school}".
- Teachers can open the tutor's profile from the approval queue (new **Profile** column).
- The staff session log shows the **space and check-in times**, with no Meet column.
- Service hours can also be backed by both students checking in (rule 8).

### Independent path
- **Online (Google Meet) or in person at a public library.** Today it's online only.
- Tutors pick **how they meet** (Online / In person / Both) and **which libraries** (from a curated list).
- Browse adds a **How you meet** filter (Online / At a library) and a format label on cards.
- Booking chooses Online or Library (whichever the tutor doesn't offer is disabled), and a library for library sessions.
  Confirmation for a library session shows "Meet at {library}", Directions and Check in. No Meet is created.
- **Rate & payout move into onboarding** for independent tutors (today they're dashboard setup steps). See Q4.
- Requests add **Online / Library / Either**. Match reasons add the format.
- Parents can see check-in times for library sessions.
- On Trust & Safety, the ID checks add an **area** column, and the session log shows the **library or the Meet link**.

---

## 2. Schema changes (Prisma diff)

The current schema already has `PathProfile`, `IndependentTutorProfile` (= the spec's IndependentTutor),
`IndependentTutorSubject` (= TutorSubjectRate), `Payout`, `trust_safety`, `User.schoolId` (nullable), and the
Session payment fields. What's new:

```prisma
enum TeachingStyle { step_by_step  uses_homework  practice_problems  practice_quizzes  visual  test_prep  patient_beginners }
enum LocationKind  { school_space  public_place  online }

/// One per tutor per path (Maya's school profile and her independent profile can differ). See Q3.
model TutorProfile {
  id             String          @id @default(cuid())
  userId         String
  path           Path
  displayName    String
  headline       String?         // ≤ 70
  bio            String?         // 40–600
  teachingStyles TeachingStyle[] @default([])
  locationText   String?         // independent: "Arlington, VA"; school: derived, not stored
  completeness   Int             @default(0)   // 0–100, recomputed on save
  hiddenAt       DateTime?       // set when a report hides the profile
  updatedAt      DateTime        @updatedAt
  createdAt      DateTime        @default(now())
  user User @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@unique([userId, path])
}

/// Curated, admin-managed list. Only libraries for now.
model PublicPlace {
  id      String  @id @default(cuid())
  name    String
  kind    String  @default("library")
  address String
  city    String
  state   UsState
  lat     Float?
  lng     Float?
  active  Boolean @default(true)
  tutors   TutorPlace[]
  sessions TutoringSession[]
}

model TutorPlace {
  tutorId       String
  publicPlaceId String
  tutor User        @relation(fields: [tutorId], references: [id], onDelete: Cascade)
  place PublicPlace @relation(fields: [publicPlaceId], references: [id], onDelete: Cascade)
  @@id([tutorId, publicPlaceId])
}

model School {
  // approvedSpaces String[] stays (spec allows "keep it as an array"); bell times stay in SchoolSlot.
}

model User {
  + preferredSpace String?            // school path availability step
}

model IndependentTutorProfile {
  + formats Format[] @default([online])   // independent formats, separate from User.formats (school)
}

model HelpRequest {
  + formatPref String?   // "online" | "library" | "either" (independent only)
}

model TutoringSession {
  + locationKind     LocationKind?
  + publicPlaceId    String?        // independent in person
  + learnerCheckInAt DateTime?
  + tutorCheckInAt   DateTime?
  + noShowFlaggedAt  DateTime?      // set by the check-in watchdog
  // `location` keeps the school space name (an approved space at booking time).
}
```

**Migration and backfill**
- `TutorProfile`: no backfill. There are no real tutors, and the seed creates complete profiles for the demo tutors.
- `locationKind`: `online` where `format = online`, `school_space` where school + in person, `public_place` never yet.
- `IndependentTutorProfile.formats`: backfill `[online]` (everyone today is online only).
- Seed: the Fairfax County Public Library branches (§9), managed afterwards from an admin page, then demo
  school spaces (Library, Learning commons, Room 204 (Math), Room 112 (Science)), and demo tutors matching the
  prototype (school tutors Maya, Dev, Lena and Priya; independent tutors Arun, Rosa, Theo and Sam; Maya also independent), with full profiles.

`User.bio` and `User.image` stay. Learners still use them, and dropping them later is a separate cleanup.

---

## 3. The active path, end to end

- **Storage:** an httpOnly cookie `tierup-path` (`school` | `independent`), next to the existing `tierup-mode`
  cookie. It's set by a server action from the header switch. The default is the path the user holds for their
  current mode. If they hold only one, the switch shows that path and an "Add the other path" link to Settings.
- **Server helper:** `src/server/scope.ts`
  - `getActivePath(user)`: reads the cookie and clamps it to a path the user actually holds for the current role.
  - `requirePathScope(user)` returns `{ path, schoolId? }`, plus Prisma fragments:
    `sessionWhere()`, `threadWhere()`, `requestWhere()`, `tutorWhere()`. Every data-access function in
    `services/` takes the scope as an argument instead of reading `path` from query params.
  - Staff: `staffScope(staff)` is always `{ path: "school", schoolId }`. T&S: `safetyScope()` is always
    `{ path: "independent" }`. These replace the ad-hoc filters in `moderation.ts` and `trust-safety.ts`.
- **UI:** `app-header.tsx` gets the `PathSwitch` (moved from `find/page.tsx` and `dashboard/independent-dashboard.tsx`)
  and the banner. `/find?path=` and `/dashboard?view=` become redirects that set the cookie, so old links still work.
- **Tests:** one isolation test per repository function: school data never leaks under the independent scope and
  vice versa, staff never see independent rows, and T&S never sees school rows.

---

## 4. SPEC §8 rules: where they're enforced, and the test that proves each

| # | Rule | Enforced in | Test |
|---|---|---|---|
| 1 | School sessions: approved space, school hours, same school, no online | `policies/session.ts` → new `assertSchoolBooking()`, called from `services/booking.ts` (book + reschedule + request accept) | `booking.test.ts`: rejects an unknown space, an off-hours slot, cross-school, `format=online` |
| 2 | School discoverability (+ profile complete) | `policies/discoverability.ts` → `discoverableTutor()` gains `tutorProfiles: { some: { path: "school", completeness: 100, hiddenAt: null } }` | `discovery.test.ts`: an incomplete or hidden profile isn't listed in Browse, Match or request fan-out |
| 3 | Independent: online or in person; in person needs a PublicPlace the tutor lists | `services/independent-booking.ts` → `assertIndependentLocation()` | `independent-booking.test.ts`: a place not in TutorPlace is rejected, a free-text address is rejected, online needs the tutor to offer online |
| 4 | Independent discoverability (+ profile complete, online format gating) | `discoverableIndependentTutor()`; the format filter in `browseIndependent()` | `discovery.test.ts`: each missing condition hides the tutor |
| 5 | Meet only after payment, single-use, new Meet on reschedule, never for library sessions | the Stripe webhook → `independent-sessions.ts` (already); add the `locationKind === "online"` guard | `independent-sessions.test.ts`: a library session paid → no Meet call |
| 6 | Price = rate × min/60 + service fee; 10% platform; amounts frozen at booking | `policies/independent.ts` `priceFor()` (already) | existing `independent.test.ts` |
| 7 | Cancellation: free ≥24h; first-session 15-min refund; tutor cancels → full refund | `services/lifecycle.ts` + `independent-sessions.ts` `notAFit()` (already); check that it works for library sessions (no Meet) | `independent-sessions.test.ts`: library first session, refund inside 15 min |
| 8 | Hours only if the learner confirmed **or both checked in** | `services/hours.ts` `logHours()` | `hours.test.ts`: unconfirmed + both check-ins → logged; one check-in only → refused |
| 9 | Data isolation | `src/server/scope.ts` + staff/T&S scopes | per-function isolation tests (§3) |

The new profile rules (contact-info filter, length limits) live in `lib/validation/tutor-profile.ts`
plus `lib/moderation.ts` (`detectContactInfo` already exists, so extend it with social handles), and are run on the server in
`services/tutor-profile.ts`. Check-in rules go in `policies/checkin.ts`: the window opens at start−15m, only
participants can check in, only in-person sessions, and check-in is idempotent.

---

## 5. Third-party setup

| Service | Status | V2 work |
|---|---|---|
| Stripe Connect Express + Payment Element | built | Rate & payout onboarding step returns to `/onboarding` instead of `/dashboard/setup` |
| Stripe Identity | built | starts when an independent tutor finishes onboarding (today: from dashboard setup) |
| Google Meet (TierUp Workspace organizer) | built | skip for `locationKind != online` |
| Google OAuth "Connect Google" (calendar sync) | built, optional | unchanged; not a listing requirement (decision 11-27) |
| Stripe 1099s | none | turn on 1099 e-delivery for connected accounts in the Stripe dashboard (a setting, no code) |
| Resend | built | new templates (§7, M6) |

New env vars (no file storage and no scanning services are needed): `SCHOOL_ONLINE` (default off: hides online school sessions, transcripts, AI summaries and cross-school).

---

## 5a. Public site: landing, For schools, Pricing (landing handoff)

**What changes:** the three public pages are rebuilt from the reference HTML: a teen-first landing page with gold
"Through your school" and pink "On your own" cards, a subject strip, example tutor cards, How it works per path, a
separate For parents section and a new footer. Variant B (school only) is the same page with the independent parts
removed and the layout closed up. For schools loses every mention of online sessions. Pricing computes its example
from the fee config.

**Where:** the existing routes `/` (`src/app/(public)/page.tsx`), `/for-schools` and `/pricing`, statically rendered.
The flag is read at build time, so changing `INDEPENDENT_PATH` needs a redeploy (as today). The handoff's flag name
`INDEPENDENT_PATH_ENABLED` maps to our existing `INDEPENDENT_PATH=on`; no new flag.

**Design tokens** (one place: the `@theme` block in `src/app/globals.css`, which already holds most of them):
- Colours: already match the spec (bg, surface, ink, gold and pink ramps, neutrals). Add `--color-muted: #64534A`.
- Fonts: Archivo (variable, `wdth` axis) and Barlow are already self-hosted with `next/font`. Add **Barlow Condensed 700**
  (logo wordmark only) and Barlow 700 if the reference uses it. This answers the handoff's font question: self-host.
- Headings: `.h` is already Archivo 800 at 112% width; change letter-spacing from −0.01em to **−0.015em**.
- Radius 4px (exists). **Focus ring:** change site-wide from 2px gold to **3px ink with a 2px offset**. The gold ring
  is hard to see on cream, so this improves the app too.
- Blueprint corners: the existing `Card blueprint` already draws the "+" marks; reuse it.

**Components** (new ones in `src/components/site/` unless noted):
- `Logo`: update the existing `LogoMark` / `Wordmark` to the spec: the Climber SVG, "Tier" ink + "Up" pink in Barlow
  Condensed 700, the "TEAM UP, TIERUP" tagline underneath, sizes sm 34px / md 44px, link label "TierUp, home".
  The app header uses the same component, so the brand matches everywhere.
- `SiteHeader` (replaces `PublicHeader`): the phone Menu button with `aria-expanded` / `aria-controls`, closing on
  Escape and on link click. `SiteFooter`.
- `Button` variants on the existing `ButtonLink`: add primary-pink (pink 700, light text), outline-gold, outline-pink and outline-ink. At least 44px tall.
- `PathCard` (gold | pink), `SubjectStrip` (a focusable, labelled, sideways-scrolling region), `HowItWorksColumn`,
  `ParentsSection`, `PriceBreakdown` (uses the existing `priceFor()` and `feeConfig()`).
- **`TutorCard` (shared):** built once in `src/components/discovery/tutor-card.tsx` from the landing reference
  (initials, name, meta, "Free" or "$X/hr", headline, subjects, the Teacher-approved / ID-verified tag and a format tag,
  and a top border in the path colour). The landing page feeds it **static example data**, labelled "Example tutors".
  In M3, Browse, Home and Match switch to it, replacing today's `TutorCard`, `TutorMiniCard` and `IndependentTutorCard`.
  That also fixes the out-of-date "Google Meet" label on every independent card.
- A `/dev/components` page showing every component in both colours, **served only in development** (404 in production).

**Link targets** (the handoff's `/signup` doesn't exist here; use our real routes):
- Get help → `/onboarding?role=learner&path=school` · Tutor for service hours → `/onboarding?role=tutor&path=school`
- Find a tutor → `/onboarding?role=learner&path=independent` · Tutor for pay → `/onboarding?role=tutor&path=independent`
- "go independent" → `/onboarding?role=learner&path=independent` · Log in → `/login`
- "Join the waitlist" and "Talk to us" / "Bring TierUp to your school": see questions P2 and P3.

**Pricing maths:** `PriceBreakdown` calls `priceFor(2000, 60)`, giving price $20.00, service fee $1.50, total $21.50, and
the tutor receives $18.00 (already true in `src/server/policies/independent.ts`). Unit tests cover the 60- and 30-minute cases
($10.00 / $1.50 / $11.50 / $9.00) and "Tutors from $10/hr" from `RATE_MIN_CENTS`. No price is typed into the markup.

**The site must not promise what the app doesn't do yet.** The landing page says the school path is never online, but
school online booking is only turned off in M4. So `SCHOOL_ONLINE` (off by default) moves into this milestone: with it
off, school booking and requests offer in person only, the online format is hidden in onboarding and Settings, and
cross-school matching (online only) is off. Meet, transcripts and AI summaries stay in the code behind the flag.

**Checking against the reference:**
- Add `playwright.config.ts` and `tests/e2e/` (Playwright and `@axe-core/playwright` are already installed). M7 reuses this setup.
- Screenshots at 375×667 and 1280×900 next to the reference HTML, with the differences written to `QA-site.md`.
- axe on every page at both sizes. Keyboard tab-through, including the menu.
- Copy checks: variant B contains no "Independent", "Google Meet" or "$". For schools contains no "online" or
  "Google Meet". On the phone, the first path card starts above 667px (the spec says 288px).
- Lighthouse mobile ≥ 95 (performance, accessibility, SEO), run locally against a production build.

## 5b. Sign-in by path (M8, planned 2026-12-01)

**Decided:** the **independent path signs in with Google, using a Gmail address only**. The **school path keeps both**
ways in: the emailed sign-in link and "Continue with Google". Google is used **for authentication only**.

**Why not Gmail-only for the whole app:**
1. **Teachers can't be verified with Gmail.** School staff are recognised by their school email domain
   (`staffEmailDomains`), which gives a teacher access to approvals, hours and reports for their school.
2. **Many districts block outside apps for students' school Google accounts** (Google Workspace for Education, under
   18), so a pilot would wait on each district's IT approving TierUp.
3. **Not every student has a personal Gmail.** Making one is friction on the free path, and moves students to an account
   the school doesn't manage.
4. **The email link is safe enough at school.** School mailboxes are managed, and school sessions are free, in person and
   overseen by teachers.

The paid path is personal, outside any school, involves money and is moderated by TierUp, so a Google login (with
Google's 2-step verification and account recovery) is the right bar there, and it keeps the two paths clearly apart.

**Sign-in today** (`src/auth.ts`, `src/app/(public)/login/page.tsx`): Google or an email link, for any account. People sign
in before they choose a path (onboarding), and can add the other path later in Settings. Google asks for
`openid email profile` only, but the Prisma adapter stores Google's access, refresh and ID tokens in `Account`, and
`allowDangerousEmailAccountLinking` joins a Google login to an email-link account with the same address. Meets come from
TierUp's Workspace account, and the tutor's "Google" setting is just an email field, so no feature needs Google API access.

**The plan:**
1. **One rule:** `independentSignInOk(user, accounts)`, a pure function. It's true only when the account has a linked
   Google login with a verified `@gmail.com` (or `@googlemail.com`) address. Every check below uses it.
2. **Choosing the independent path requires it.** Sign-in still comes before the path choice, so the check sits where the
   path is chosen:
   - **Onboarding › Path:** "On my own" on an email-link account shows "The independent path uses Google sign-in with a
     Gmail address" and a Continue with Google button. That button signs in with Google, links it, and returns to the
     same step with the draft kept.
   - **Settings › Add the independent path:** the same.
   - **The server:** `completeOnboarding()` and adding a path refuse the independent path without it.
3. **Every later sign-in uses Google.** The `signIn` callback turns away an email link for an account holding the
   independent path ("Use Continue with Google"). It also refuses a non-Gmail Google login for those accounts.
   School-only accounts keep both ways in.
4. **Login by path:** the independent entry points (landing "Find a tutor →" and "Tutor for pay →", and Pricing) go to
   `/login?path=independent`, which shows only Continue with Google and "Use your Gmail account". The general login page
   keeps both options and explains the rule.
5. **Google for authentication only:**
   - **Scopes:** `openid email profile` with `prompt: "select_account"`. Google can't be told to show only Gmail
     accounts, so the Gmail check runs on our server after Google answers.
   - **No stored tokens:** wrap the adapter's `linkAccount` so it drops `access_token`, `refresh_token` and
     `id_token`, keeping only the provider and account ID.
   - **Verified email only:** require Google's `email_verified` before an existing account is linked.
6. **Google Cloud (no code):** OAuth consent screen External, only the non-sensitive email and profile scopes (no Google
   review needed), the production redirect URI `…/api/auth/callback/google`, and the app published.
7. **Copy:** the Path card, For schools, Pricing, waitlist, parent consent page and email, and the Privacy draft all say the
   paid path uses Google sign-in with a Gmail address, and that TierUp receives only the name and email.
8. **Data and tests:**
   - **Data:** no real users, so no migration. Demo independent users get a seeded Google `Account` row.
   - **Unit tests:** the rule (Gmail vs other domains, unverified email, linking Gmail to a school-email account) and the
     sign-in refusals.
   - **Browser tests:** `signIn()` in `tests/e2e/helpers.ts` gains a `google: true` option that seeds the `Account` row,
     because tests can't drive Google's real login page. New tests check that the email-link form is refused for an
     independent account, and that the independent login shows only Google.
9. **Rollout:** behind `INDEPENDENT_PATH` like the rest of the paid path. No database migration.

**Watch:** some districts' mail filters quarantine sign-in emails. Test the email link with the pilot school's IT.

## 6. Milestones (match PROMPTS.md 2–8, renumbered for what's left)

**Order:** M1 is done. **P (the public site) comes next**, before M2. Production currently shows the old school-only landing
page, which promises online Meet sessions, and P also builds the shared `TutorCard` that M3 needs. Then M2–M7 as below.

**M1: Active path + schema** (Prompt 2)
Migration + backfill + seed, `scope.ts`, header Path switch + banner, existing services moved to the scope, isolation tests.
*Demo:* switch paths in the header. Find, Sessions, Dashboard and requests all follow, and staff/T&S stay scoped.

**P: Public site** (landing PROMPTS.md 2–5, in one milestone)
P1, foundation: tokens, focus ring, logo, buttons, `SiteHeader` / `SiteFooter`, `PathCard`, `SubjectStrip`, the shared `TutorCard`,
`/dev/components`, and the Playwright setup. P2: landing page variants A and B from one page, with Open Graph tags
(a logo-on-cream image, no people). P3: For schools and Pricing (`PriceBreakdown`). P4: the `SCHOOL_ONLINE` flag (off) in
booking, requests, onboarding and Settings; chat contact-detail filtering (`Message.originalBody`, redaction, staff-only
original); the `/waitlist` page; the `SCHOOLS_CONTACT_EMAIL` mailto link. P5: axe, keyboard, contrast, Lighthouse, visual comparison, copy checks, `QA-site.md`.
*Demo:* the three pages at 375 and 1280 match the reference, and flipping `INDEPENDENT_PATH` switches A ↔ B with no gaps.

**M2: Onboarding step engine + profile builder** (Prompt 3)
A step engine from (role, path) with prototype labels, the new Your profile step (name, headline, About, chips, live
preview using the real `TutorCard`, autosave drafts), school availability + preferred space, independent "Where & when"
(formats, library multi-select, times), rate & payout inside onboarding, consent copy per role × path, and on-finish actions.
Mobile 1af/2b/2f. Tests: four step lists, validation, contact filter.
*Demo:* all four onboarding combinations end to end, and a tutor's card looks like the preview.

**M3: Profiles, browse, match, requests** (Prompt 4)
Browse, Home and Match switch to the shared `TutorCard` from P (with "Online + library" / "Online only" / "Library only" /
"At school" format tags). Public profile page per spec, Edit/View on the dashboard, strength meter (1ag), school filters (subject, Lunch/After
school, spaces info), independent filters (subject, Online/Library, max price), format labels, discoverability with the
profile rule, match reasons per path, request Online/Library/Either, staff approval queue Profile column.
*Demo:* a learner finds and opens profiles on both paths, and a teacher reviews a profile before approving.

**M4: Booking, check-in, confirmation** (Prompt 5)
School booking: in person only, space select, rule 1. Independent: Online/Library + library select, rule 3, no Meet for
library. Three confirmation pages (school space, library, online). Check-in UI + the watchdog job (cron) for nudges and
no-show flags. Parent view of check-ins. (Turning off school online booking moved to P.)
*Demo:* book at school, at a library and online; check in from two browsers.

**M5: Sessions, confirm, dashboards** (Prompt 6)
Session details panel (Meet box or location + check-in + "Paid $X"), the confirm modal feeding hours (with check-in
backing) or payment release, school dashboard upcoming-with-Check-in, independent dashboard "Rate · Edit" + Check in.
*Demo:* finish a school session (hours to teacher) and a library session (payment released).

**M6: Staff + Trust & Safety deltas** (Prompt 7)
Staff session log: space + check-in columns, no Meet column. T&S ID checks: the area column, "Verified · listed / hidden until
setup done" including the profile, session log library-or-Meet, reports can **hide a profile**, auto-flags on profile text.
*Demo:* a T&S agent hides a profile from a report, and a teacher audits check-ins.

**M7: Notifications, mobile, a11y, QA** (Prompt 8)
Booking email with the location or Meet, "check in now" reminder, library directions, the profile-hidden notice.
Mobile layouts 1af, 2b, 2f, 2i, 2l and 375px pass. Contrast on the gold/pink tags. Playwright (set up in P) for the 4 onboardings,
school booking, library + online booking, no-show refund, hours sign-off and T&S verify.
**QA.md**: prototype vs app, screen by screen.

**M8: Sign-in by path** (§5b, planned 2026-12-01)
The independent path signs in with Google using a Gmail address only; the school path keeps the email link and Google.
The rule `independentSignInOk()`; the check at onboarding's Path step, Settings › Add a path and on the server; the
`signIn` callback refusing other sign-ins for independent accounts; `/login?path=independent`; no stored Google tokens;
copy; tests.
*Demo:* sign up for the independent path with a Gmail Google login; an email link is turned away for that account; a
school account still signs in by email link and adds the independent path by linking Gmail.

---

## 7. Risks

- **Removing school online sessions** removes Meet transcripts and AI summaries on the school path, and makes the
  `CROSS_SCHOOL` feature meaningless. That's a lot of shipped work going dark. I'll gate it behind `SCHOOL_ONLINE` instead of deleting it.
- **Safety of library meetups between minors and strangers** is a new real-world risk. Check-in is honor-system
  (no geofence). Parent visibility helps, but the T&S playbook needs a "didn't show / felt unsafe" path.
- **No profile photos** is a deliberate break from the prototype and SPEC §3 ("Photo, required for listing"). QA.md
  will record it as intentional. The Google sign-in picture stays visible only to its owner, in their own header.
- **Library-only coverage is Fairfax County.** Independent learners elsewhere can only book online.
- **Vercel Hobby**: the check-in watchdog needs a frequent cron. The 5-minute cron already runs off Vercel, so the watchdog can be added there.
- **The global path switch** touches nearly every service signature, so this is the riskiest refactor. It goes first, with isolation tests.

---

## 8. Decisions (2026-11-30) and what's still open

**Decided**
- **Q1, online school sessions:** they go behind `SCHOOL_ONLINE` (off by default). Meet, transcripts, AI summaries and
  cross-school stay in the code, but school booking is in person only while the flag is off. There are no real
  sessions to move.
- **Q2, Google:** independent online sessions still run on **Google Meet**, created by TierUp's own Workspace account
  (`GOOGLE_MEET_ORGANIZER`). There's no other video platform. "Connect Google" only syncs the tutor's own calendar, so
  online listing doesn't depend on it.
- **Q3, profiles:** one profile per tutor per path. A second profile starts as a copy of the first.
- **Q5, existing tutors:** there are no real tutors, so there's no grace period or backfill. Every tutor in the database
  was demo data. The seed is rewritten so its demo tutors (the prototype's Maya, Dev, Lena, Priya, Arun, Rosa, Theo
  and Sam) have complete profiles, and the `TutorProfile` migration adds no rows. `PROFILE_REQUIRED` is dropped: a
  complete profile is always required.
- **Q6/Q7, uploads:** **none.** Tutor profiles have no photo and no intro video, so there's no file storage and no image or
  video scanning. Profile text is still checked automatically when saved (phone numbers, emails, social handles, "pay me
  directly"), and a report can still hide a profile.
- **Libraries:** Fairfax County Public Library branches only. That's Oakton, Patrick Henry (Vienna), Dolley Madison
  (McLean), plus the other FCPL branches. This replaces the handoff's mixed DMV list (Arlington, Bethesda, Silver
  Spring, MLK DC). See §9 for the list. Library sessions are therefore Fairfax County only at launch.
- **Tax forms:** Stripe Connect sends the 1099s. In the Stripe dashboard, turn on 1099 e-delivery for connected accounts
  (Express accounts give their tax details during Stripe onboarding). TierUp shows a note in payout settings: "Stripe
  emails your 1099 if you earn above the IRS threshold." Parent-held accounts for tutors under 18 get it in the
  account holder's name.

**Decided for the public site (2026-11-30)**
- **P1, parent consent:** required on the **independent path** for under-18s (as today). The school path keeps
  `PARENT_CONSENT` off. Copy changes from the reference:
  - Variant A, For parents: "**Parent consent.** On the independent path, every student under 18 needs a parent's consent."
  - Variant B (school only) has no consent on its path, so that point becomes a true one:
    "**Teachers approve every tutor.** A teacher signs off each tutor for each subject before they can be booked."
- **P2, chats really filter contact details.** The copy stays ("Chats filter out phone numbers and social handles"), and the
  app changes to match:
  - Phone numbers, email addresses and @handles are **replaced with "[removed]"** before the message is saved for the
    other person, so they never see them. Phrases like "text me" or "snapchat" aren't removed (they hold no contact
    data) but are still flagged.
  - The original text goes into a new `Message.originalBody` field, shown **only** to school staff or Trust & Safety
    in the report view, so moderation still has the evidence.
  - The automatic report works as today. The sender sees a note: "We removed contact details from your message. Keep
    chats on TierUp."
  - The same redaction applies to request descriptions and responses. Profile text keeps rejecting contact details
    outright (M2).
  - This goes into milestone P, so the site's promise is true the day it ships. Tests: each pattern is redacted, the
    recipient never receives the original, staff and T&S can read it, and other students can't.
- **P3, "Join the waitlist":** a small public `/waitlist` page (email, school name, student or staff) that saves to the
  existing `SchoolWaitlist` table, which admins already review. Rate-limited like sign-in.
- **P4, "Talk to us" / "Bring TierUp to your school":** a `mailto:` link to **info@tieruplearning.org** (given
  2026-12-01; built in as the default, and the `SCHOOLS_CONTACT_EMAIL` setting can override it).
- **P5, Pricing:** production will run with the paid path on, so Pricing shows both cards. While the flag is off
  (local, previews), the page and its link are hidden.
- **P6, analytics:** none.

**Turning on the independent path in production (launch checklist).** You asked for the paid path to be on in
production. That's a change to the hosting settings (`INDEPENDENT_PATH=on`), which you make yourself; I won't change
production. Before it's flipped, these need to be true, or learners will be offered things the app can't do yet:
1. **Hosting:** Vercel Hobby forbids commercial use, so payments need **Vercel Pro** (or the Cloud Run deploy in DEPLOY.md).
2. **Stripe live mode** checked end to end, which was never done with real Stripe: Connect onboarding finished, a real
   Payment Element payment, a transfer, a payout. Also live webhook secrets, and 1099 e-delivery turned on.
3. **Library sessions:** the new site promises "online or at a public library", but library booking and check-in arrive
   in **M4**. Turn the flag on after M4, or turn it on earlier with the library line removed from the site until then.
4. Migrations deployed (`npm run db:deploy`) and the catalog seeded (`npm run db:seed:catalog`, which adds the libraries).
5. Trust & Safety staffed: at least one `trust_safety` user added by an admin, and alert emails reaching them.
6. **Google sign-in (M8):** the OAuth consent screen published with only the email and profile scopes, and the production
   redirect URI added (§5b, step 6).

**Decided: sign-in by path (2026-12-01, §5b)**
- The independent path signs in with **Google using a Gmail address only**, and Google is used for authentication only (no
  stored tokens, no extra scopes).
- The **school path keeps both** the emailed sign-in link and Continue with Google. The app as a whole is **not** Gmail-only,
  because teachers are verified by their school email domain, many districts block outside apps for students' school
  Google accounts, and not every student has a Gmail.

**Still open: sign-in (M8)**. These are my recommendations; I'll build to them unless you say otherwise.
1. **Which addresses count:** `@gmail.com` and `@googlemail.com` only, not Google Workspace addresses (school accounts
   often block outside apps, and Gmail keeps the paid path personal).
2. **Accounts on both paths:** a school-email account adds the independent path by **linking a Gmail Google login**.
   Emails keep going to the school address, and one person keeps one account. (The alternative: the account's own
   email must be the Gmail, which in practice means a separate account for the paid path.)
3. **Trust & Safety and admins:** unchanged for now (any sign-in). Requiring a TierUp Workspace Google login for them is
   a later hardening step.

**Still open: the app**
1. **Q4:** the rate & payout step sends tutors to Stripe, and also offers "Finish payout later" (the tutor stays hidden until
   it's done). I'll build it this way unless you object.
2. **Q8:** check-in is a tap with no location check (my default).
3. **Q9:** "school hours" means the school's existing bell-time slots, before school included (my default).

## 9. Library launch list (Fairfax County Public Library)

Seeded by `npm run db:seed:catalog` (production-safe) from `prisma/seed/libraries.ts`. Addresses and coordinates come from
fairfaxcounty.gov/library/branches/branch-locations-and-hours, read 2026-11-30.
- **Oakton Library** (Oakton), **Patrick Henry Library** (Vienna), **Dolley Madison Library** (McLean)
- Burke Centre, Centreville Regional, Chantilly Regional, City of Fairfax Regional, George Mason Regional (Annandale),
  Great Falls, Herndon Fortnightly, John Marshall (Alexandria), Kings Park (Burke), Lorton, Martha Washington
  (Alexandria), Pohick Regional (Burke), Reston Regional, Richard Byrd (Springfield), Sherwood Regional (Alexandria),
  Thomas Jefferson (Falls Church), Tysons-Pimmit Regional (Falls Church)
- **Kingstowne Regional:** seeded but **inactive**. The county's page says the old building closed Feb 14, 2026 and the
  new one is "opening soon". Turn it on once it's confirmed open.
- Not included: Culmore (closed), and the Virginia Room (a local-history room inside City of Fairfax Regional).
  There is no Woodrow Wilson branch (my earlier list was wrong).

Demo tutors meet at Oakton, Patrick Henry and Dolley Madison.

## 10. Progress

**Next session: start from `NEXT-STEPS.md`.** M1–M8 are done. What's left is in NEXT-STEPS.md › Smaller leftovers and Waiting on the user.


- **M1 done (2026-11-30, not committed):** migrations `two_paths_v2` and `school_spaces`, Fairfax libraries in the catalog,
  demo seed rewritten, the active path (`src/lib/active-path.ts`, `src/server/scope.ts`, the `/path` route), the header
  Path switch with a dot for unread chats on the other path, the banner, and Home / Find / Sessions / Dashboard scoped
  to the active path. Tests: `tests/unit/active-path.test.ts`, `tests/integration/path-isolation.test.ts`.
- Out-of-date copy left for M3/M4: independent Browse still says "Independent tutors meet online only", and every card says
  "Google Meet", until library formats and booking land.

- **P done (2026-11-30, not committed):** see `QA-site.md`.
  - **Pages:** the landing page (variants A and B from `INDEPENDENT_PATH`), For schools, Pricing (worked out from
    `feeConfig`), `/waitlist`, the Open Graph image, and `/dev/components` (dev only).
  - **Shared parts:** `src/app/(public)/site.css` (scoped to `.lp`, on theme tokens), `src/components/site/*`, the shared
    `PathTutorCard`, and the Climber logo with the Barlow Condensed wordmark.
  - **App changes:** `SCHOOL_ONLINE` (off by default) in booking, requests, onboarding and Settings; chats, requests
    and responses replace contact details with "[removed]", and `Message.originalBody` keeps the original for staff
    and T&S only (migration `message_original_body`); the focus ring is now ink.
  - **Fixes found on the way:** fonts never loaded (tokens resolved on `:root`), and `robots.txt` blocked `/pricing`.
  - **Tests:** 296 unit and integration tests pass (vitest now runs with `SCHOOL_ONLINE=true` for the online machinery;
    `tests/unit/site.test.ts` covers the default). Playwright (`npm run test:e2e`) has 17 browser checks including axe
    for both variants. Lighthouse mobile scores are 95–96 for performance and 100 for accessibility and SEO.
  - **Still needed:** Privacy / Terms pages before their footer links come back. (The contact address came on 2026-12-01:
    info@tieruplearning.org.)
- **M3 done (2026-12-01, not committed):** profiles, Browse, Match and requests.
  - **Listing rule (SPEC §8 rules 2 and 4):** on both paths a tutor is listed only with a complete, unhidden profile
    (`listedProfile()` in `discoverability.ts`). The independent setup checklist gains a "Your profile" step.
  - **Cards:** Browse, Home and Match on both paths use the shared card, with the tutor's own name and headline,
    "At school" or "Online + library / Online only / Library only", and the rating.
  - **Filters:**
    - School Browse: Subject and When (Lunch / After school), plus a line listing the school's spaces. The
      In person / Online filter only shows with `SCHOOL_ONLINE`.
    - Independent Browse: adds How you meet (Any / Online / At a library). The outdated "online only" note is gone.
  - **Profile page** (`/tutors/[id]`, one layout for both paths): headline, About, How I teach, subjects (with rates
    on the independent path), Where we'll meet (school spaces, or Meet plus libraries), reviews, and a booking box
    per path. Learners see only tutors they could book; tutors see their own ("View my profile", with a note when
    they aren't listed); school staff see tutors at their school from the approval queue, which has a new Profile column.
  - **Match me:**
    - School reasons are free-time overlap, the approving teacher, and the school space.
    - Independent Match me is new: open times that fit, the rate, and online or a library (a library the learner
      picked counts extra).
  - **Requests on the independent path:** Online / Library / Either. They reach only listed independent tutors who
    teach the subject, can meet that way, and aren't at the learner's school. Replies show the rate. Independent
    tutors get an "Open requests" inbox on their dashboard.
  - **Found and fixed:** ratings and session counts were counted across both paths (a school rating showed on an
    independent profile). Now they're per path.
  - **Tests:** 323 pass (new: `tests/integration/discovery-v2.test.ts`). Clicked through as a learner on both paths,
    a tutor viewing their own profile, an independent tutor's dashboard, and a teacher's approval queue.
  - **Not done:** the optional profile-strength meter (wireframe 1ag).
- **M8 done (2026-12-01, not committed):** sign-in by path (§5b), built to the three defaults in §8.
  - **The rule:** `independentSignInOk()` in `src/lib/sign-in.ts`. A linked Google login with a `@gmail.com` or
    `@googlemail.com` address.
  - **Where it's checked:**
    - Onboarding's Path step, with a "Continue with Google" box that links Google and returns to the same step.
    - Settings › Add the independent path, the same box, with "Add path" disabled until Gmail is linked.
    - `completeOnboarding()` and `addPath()` on the server (`assertIndependentSignIn`).
  - **Sign-in:** `signInDecision()` in the `signIn` callback refuses three things. An email link for an account holding
    the independent path ("use Google"); a non-Gmail Google login for such an account ("use your Gmail"); and a Google
    address that Google hasn't verified. The login form now forwards any refusal to the login page instead of "check
    your email".
  - **The login page:** with `?path=independent`, or a callback into independent onboarding (the site's "Find a
    tutor" and "Tutor for pay" links), it shows only Continue with Google.
  - **Authentication only:** the adapter stores no Google tokens (`withoutTokens`), and Google's account picker always
    shows (`prompt: "select_account"`).
  - **Copy:** the onboarding path cards, Pricing, the parent consent page and email, and the Settings paths text (which
    also lost its "Google Meet only").
  - **Different from the plan, on purpose:**
    - **A small migration (`account_email`):** `Account.email`, filled in at each Google link and sign-in. Auth.js
      doesn't keep which address a Google login uses, and the rule needs it.
    - **No seeded Google logins for the demo users:** a made-up Gmail address could belong to a real person, who could
      then sign in as a demo user on a preview. The demo doesn't need them, because the rule is checked at sign-in and
      when a path is chosen.
  - **Tests:** 362 vitest tests pass (new: `tests/unit/sign-in.test.ts`, `tests/integration/sign-in.test.ts`; the test
    helper `linkGmail()`). 45 Playwright checks pass (new: `tests/e2e/sign-in.spec.ts`; `signIn(…, { gmail })`).
  - **Not tested by machine:** the real round trip through Google's own sign-in page. Try it once locally (the Google keys
    are in `.env`): sign in by email link with a non-Gmail account, pick "On my own", Continue with Google, choose a Gmail
    account, and you're back on the Path step showing "✓ Signed in with Google as …".
  - **Still to do outside the code:** publish the Google OAuth consent screen (§8, launch checklist item 6), and update
    the Privacy draft (a Claude Doc under your review) to say the paid path signs in with Google and that TierUp receives
    only the name and email.
- **M7 done (2026-12-01, not committed):** notifications, mobile, accessibility, end-to-end tests, QA.
  - **Notifications:** most were already built (hours decisions, receipts, payment approvals, payouts, refunds, ID
    problems, profile hidden, parent emails). Added:
    - "Check in now" to both students as check-in opens. Migration `checkin_reminder` adds
      `TutoringSession.checkInReminderSentAt`, and the `checkin-reminders` job runs in `/api/cron/all`.
    - Directions in library sessions' 1-hour reminder.
    - The "How did it go?" nudge on the school path too, mentioning the teacher sign-off, for sessions from the last week.
    - The school parent booking email no longer mentions Meets while school is in person only.
  - **Phones:**
    - The onboarding profile step is three short screens below 640px (wireframe 1af: name, headline and About, how you
      teach with the preview). The wizard's Next and Back page through them, and desktop and Edit profile keep the
      single form.
    - Independent booking shows three days of times, then "Show more days".
    - No signed-in page scrolls sideways at 375px (tested).
  - **Accessibility:** axe finds no problems on every signed-in page for all six kinds of user at 375px and 1280px, and on
    onboarding. A school booking works with the keyboard only (tested).
  - **End-to-end tests** (`npm run test:e2e`, 39 checks):
    - **Setup:** a separate `tierup_e2e` database, demo-seeded before every run. The test servers run with Stripe,
      Resend and Google off.
    - **Test-mode payment:** with no Stripe key (and never in production), checkout and the parent's link show
      "Pay $X (test mode)".
    - **New specs:** `app-a11y`, `onboarding` (the four sign-ups plus a phone one), and `flows` (keyboard school booking
      and hour sign-off, library booking with two-browser check-in, online booking with no-show refund, ID
      verification).
    - **Screenshots:** `screens.spec.ts` takes them on request (`SCREENS_DIR=…`).
  - **QA.md:** the app compared with the prototype screen by screen at both widths. Fixed on the way: dashboard kickers
    ("· School path" / "· Independent"), View/Edit profile as buttons, "Your upcoming sessions at school", the space on
    completed sessions, "Check to send hours to your teacher", and "Independent tutors near you and online". Every
    deliberate difference is listed there.
  - **Tests:** 354 vitest tests and 39 Playwright checks pass (two full Playwright runs in a row).
- **M6 done (2026-12-01, not committed):** staff and Trust & Safety.
  - **Pauses are per path** (decided 2026-12-01). Migration `tutor_pause_per_path` adds `TutorStatus.pausedIndependent`, and
    `paused` is now the school pause.
    - **School staff pause:** hides the tutor on the school path and cancels school sessions only. Before this, it also
      cancelled the tutor's paid independent sessions with no refund (a bug, now fixed).
    - **Trust & Safety pause:** hides the tutor on the independent path and cancels and refunds paid sessions there. It now
      also releases unpaid holds and emails each learner, not just the payer.
    - Messaging checks the pause for the chat's own path.
  - **Reports can hide a profile:** "Hide profile" and "Unhide profile" on report cards. School staff act on the school
    profile, and Trust & Safety on the independent one. The tutor is emailed both ways (`profileHiddenEmail`), and booked
    sessions stay on.
  - **Staff session log:** Where (the school space) and Check-ins (both times, and "Possible no-show"). The Meet column is
    gone.
  - **Trust & Safety:**
    - A new "ID checks" tab: tutor, area, rate, payout set, Google (optional), and status. Status reads "Verified · listed"
      or "Verified · hidden until setup done (what's missing)". Verify and Reject work by hand, and a rejection emails the
      tutor to retry.
    - The session log has a Where column (library or Google Meet), and shows the Meet link or the check-ins.
  - **Auto-flags** (decided 2026-12-01): profile text with contact details is still refused. The 3rd refused save within
    24 hours, in Edit profile or onboarding, files one automatic report to that path's team, at most one a day. The report
    quotes the refused text.
  - **Tests:** 352 pass, and the 17 Playwright tests pass. New tests cover both pauses staying on their own path,
    hide/unhide on both paths, both session logs, ID checks, and the repeated-refusal report.
    - **Demo, in a browser:** Trust & Safety hid Arun's profile from report #32. He vanished from learners' Browse, and
      came back when unhidden. The ID checks and both session logs read correctly, and Ms. Ortiz saw the spaces and
      check-ins.
  - **Production:** the new migration runs on the next production deploy (Vercel runs `prisma migrate deploy`).
- **M5 done (2026-12-01, not committed):** sessions, confirmation, dashboards.
  - **"Confirm it happened & review"** on both paths: It happened / No-show / Problem (stored as `cut_short`), then stars,
    tags and a comment, with the prototype's notes and toasts.
    - **School:** "It happened" confirms the session and sends the tutor's hours (`durationMin/60`) to the teacher
      straight away. "Problem" and "No-show" earn no hours here and go privately to staff, as do low ratings.
    - **Independent:** unchanged. It releases the payment, and No-show or Problem holds it for a Trust & Safety review.
  - **Rule 8** in `logHours()`: hours need the learner's confirmation or both check-ins (`hoursBacking()`). The tutor's
    checkbox now covers the case where both checked in. The teacher's hours queue shows "Backed by": "✓ Learner
    confirmed", "✓ Both checked in" or "Not yet". "Approve all confirmed" still only takes learner-confirmed rows.
  - **Session panel:** the format tag ("In person at school", "In person · library", "Online · Google Meet"), "Paid $X",
    and the prototype's place notes. Check-ins stay visible after the session, reading "didn't check in" once it's over.
  - **Dashboards:**
    - Learner Home and the school tutor dashboard share `UpcomingRow` (At school / Library / Online, "Library, at school",
      the price on the independent path).
    - `SessionAction` gives every row a Join Meet (online) or Check in (in person) button.
    - The independent Today card shows library sessions with the library and Check in.
    - The profile-strength meter (1ag, `ProfileStrength`) is on both tutor dashboards and hides once the profile is
      complete and has a first review.
  - **Tests:** 344 pass, and the 17 Playwright tests pass. Existing tests were updated for the new toasts, the hours sent on
    confirmation, and rule 8. New tests cover school "Problem", rule 8 (no backing, one check-in, both check-ins) and
    check-in data on upcoming rows.
    - **Demo, in a browser:** Alex confirmed a school session and Maya's 0.75h reached Ms. Ortiz's queue as "Learner
      confirmed". Taylor confirmed a library session and its payment was released. Home and the dashboards showed
      Check in, Join Meet and the paid price.
- **M4 done (2026-12-01, not committed):** booking, payment, Meet and check-in.
  - **School booking (rule 1):** `assertSchoolBooking()` in `src/server/policies/school-booking.ts` (re-exported from
    `session.ts`, which loads auth, so services import it directly). It allows in person only, at one of the school's
    approved spaces that the tutor meets in (`offeredSpaces()`), in school hours (before school, lunch, after school;
    evening slots only with `SCHOOL_ONLINE`), with both students at the same school. Direct bookings and bookings from a request both go through it. The app has no
    reschedule feature, so there was nothing else to cover. New bookings set `locationKind: "school_space"`. The form says
    "Where at school", shows the prototype's in-person note, and hides the Format switch unless `SCHOOL_ONLINE` is on.
  - **Independent booking (rule 3):** "How you'll meet" is Online or Library, with whichever the tutor doesn't offer disabled, plus
    "Which library" from the tutor's active `TutorPlace` rows. `assertIndependentLocation()` refuses a format the tutor
    doesn't offer and any place that isn't one of their active libraries. There's no address field anywhere. Sessions store
    `locationKind`, `publicPlaceId` and `location` (the library's name).
  - **Meet (rule 5):** `afterPayment()` runs once when payment lands. Online creates the Meet, and library sessions send
    the booked emails (with the library and a Google Maps link) and never call Meet. `ensureMeet()` and `retryMeets()` also
    skip anything that isn't online.
  - **Confirmation:** `/booked/[sessionId]` covers all three cases (school space, library with Directions, check-in and Receipt,
    and online with the Meet and Receipt). A paid checkout now redirects there, so `BookedMeet` was removed.
  - **Check-in:** `src/server/policies/checkin.ts` (pure rules) and `src/server/services/checkin.ts`. It opens 15 minutes
    before the start and closes at the end, only participants of a confirmed in-person session can check in, and a second
    tap keeps the first time. The `CheckInBox` is on the confirmation page and in the session panel (which now has a place
    box with Directions).
    - **Watchdog:** `checkin-watchdog` runs in `/api/cron/all`. 15 minutes after the start, if exactly one side has checked
      in, it sets `noShowFlaggedAt` and emails the other side once. If neither side checked in, nothing is flagged.
  - **Parents:** an under-18 learner's parent sees the library, Directions and both check-ins on their `/pay/<token>`
    page (parents have no account).
  - **Copy:** "online only" is gone from booking, Settings, the parent consent page and the consent email.
  - **Tests:** 342 pass (new: `tests/unit/checkin.test.ts`, `tests/integration/checkin.test.ts`, rule 1 in
    `booking.test.ts`, and rules 3, 5 and 7 plus webhook idempotency for library sessions in `independent-sessions.test.ts`).
    The 17 Playwright tests pass.
    - **Demo, in a browser:** a school booking, a library and an online booking (the parent paid with Stripe's test card),
      and a check-in from two browsers that the parent's page showed.
  - **Differences from the prototype, on purpose:**
    - independent booking keeps two steps: pick a time, then checkout with Stripe's Payment Element (card, Google Pay,
      Apple Pay). The prototype has a "Pay with" select in the booking panel, including PayPal, which we don't offer.
    - the parent sees check-ins on the payment link's page, not in an account.
- **M2 done (2026-12-01, not committed):** onboarding by role × path.
  - **Built:**
    - `src/lib/onboarding-steps.ts`; the "Your profile" builder (`ProfileBuilder`, live preview with the shared card,
      "Teacher approval pending" or "ID check pending"); Dashboard › Edit profile at `/dashboard/profile`
    - school "Availability" with the tutor's school spaces (`User.schoolSpaces`), and the in-person-only note
    - independent "Where & when" (Online / In person / Both, Fairfax libraries, usual times)
    - "Rate & payout" (rate with the live fee breakdown, bank or debit card, schedule; Stripe is connected after sign-up)
    - consent copy per role and path; drafts kept in the browser until sign-up finishes
    - profiles refuse contact details and payment-outside-TierUp phrases (also flagged in chats now)
    - the Apple touch icon and favicon now use the new Climber mark
  - **Tests:** 314 pass (`tests/unit/onboarding-steps.test.ts`, `tests/integration/tutor-profile.test.ts`; the
    `signUp` test helper fills in what tutors now need). Walked through in a browser: an independent tutor at
    1280px and a school tutor at 375px, including a reload mid-way and the server refusing a phone number.
  - **Differences from the prototype, on purpose:**
    - an "About you" step on the independent path (name, date of birth, city: the age rules need them)
    - no Connect Google in onboarding: TierUp hosts the Meets (decision Q2)
    - "My parent approves each payment" is a statement, not a checkbox, because it's always true
    - no photo or intro video
    - on phones the profile step is one stacked screen, not 1af's three short screens
    - learners' preferred libraries share the tutor-library table (`TutorPlace`)
  - **Moved to M3:** "View my profile" (the public profile page only lets learners in today), and the
    profile-complete listing rule.
- **Public site handoff reviewed (2026-11-30):** §5a and milestone P added. The facts in its §7 already match the app:
  the $10 minimum rate (`RATE_MIN_CENTS`), Fairfax libraries only, bank or debit payouts (no PayPal anywhere in the UI),
  independent learners 13+ and tutors 16+, and Arun from Oakton. The logo update is in P.

## 11. Housekeeping

- `design_handoff_tierup/2026-11-30/` has the files twice (loose, plus `tierup-handoff-v2/` and its `.zip`), and they're identical.
  The root `tierup-two-paths.zip` is the old 11-27 package. I suggest keeping one copy of each and deleting the zips.
- The landing handoff is there three times too: `tierup-landing-handoff/`, its `.zip`, and loose copies (`index.html`,
  `SPEC copy.md`, `PROMPTS copy.md`), all identical. I suggest keeping only `tierup-landing-handoff/`.
- `design_handoff_tierup/briefs/2026-11-30-landing-redesign.md` is the brief the landing design came from.
