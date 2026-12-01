# QA: public site vs. the reference HTML

Reference: `design_handoff_tierup/2026-11-30/tierup-landing-handoff/` (`index.html`, `index-school-only.html`,
`for-schools.html`, `pricing.html`). Checked on 2026-11-30.

## How it was checked

- **Screenshots** of every page at 375×667 and 1280×900, side by side with the reference rendered in the same browser.
- **Layout measurements** at 375px. Header, headline, subline, "How do you want to TierUp?" and the first path card sit
  at the same pixel positions as the reference (the card at y = 319 in both; SPEC.md's "288px" is approximate).
- **Automated browser tests** (`npm run test:e2e`, `tests/e2e/`):
  - axe (WCAG 2.1 A/AA) on `/`, `/for-schools`, `/pricing` and `/waitlist` at both sizes, and on variant B
  - the phone headline fits in 3 lines and the first path card starts on the first screen
  - the phone menu works from the keyboard and closes on Escape
  - the path buttons link to the right onboarding
  - copy audit: the school path never mentions online or Google Meet, For schools never does, and variant B contains no
    "Independent", "Google Meet" or "$"
  - Pricing's worked example
- **Lighthouse (mobile, production build)**, two runs each:

  | Page | Performance | Accessibility | SEO |
  |---|---|---|---|
  | `/` | 95–96 | 100 | 100 |
  | `/for-schools` | 95–96 | 100 | 100 |
  | `/pricing` | 95–96 | 100 | 100 |

## Differences, and why

| Where | Reference | Built | Why |
|---|---|---|---|
| Landing, For parents (A) | "Every student under 18 needs a parent's consent." | "On the independent path, every student under 18 needs a parent's consent." | Decision P1: consent applies on the independent path only. If `PARENT_CONSENT=true` is ever turned on, the original line comes back automatically. |
| Landing, For parents (B) | "Parent consent. Every student under 18…" | "Teachers approve every tutor. A teacher signs off each tutor for each subject before they can be booked." | Same decision: on the school-only site, the consent line would be false. |
| For schools, card 2 | "…and a parent's consent if they're under 18." | Clause removed | Same decision (also returns with `PARENT_CONSENT=true`). |
| For schools, CTA | "Talk to us" only | Adds "Already at a TierUp school? Sign up as staff." | The old page was the only way in for teachers at schools that already use TierUp. |
| "Talk to us" / "Bring TierUp to your school" | `#contact` | `mailto:` to `SCHOOLS_CONTACT_EMAIL`; until that's set, the teacher sign-up | Decision P4. **The address is still needed.** |
| Footer | For schools · Pricing · Privacy · Terms · Log in | For schools · Pricing · Log in | There are no Privacy or Terms pages yet, and inventing legal text isn't safe. Add the links when the pages exist. |
| Header, footer | Pricing link always shown | Hidden while the paid path is off | Decision P5 (Pricing 404s then too). |
| Logo link | `aria-label="TierUp, home"` | No aria-label; visible "TierUp" plus screen-reader-only ", home" | Lighthouse flagged the label for not containing the visible text (WCAG 2.5.3, voice control). |
| Pricing | No heading between the page title and the cards | A screen-reader-only "Prices by path" heading | Lighthouse heading-order. |
| Logo wordmark colour | "Up" in pink 500 | Same | Kept: it's the logo, large and decorative, not body text. |
| Waitlist page | Not designed | Built from the reference's parts (hero, gold card, buttons) | "Join the waitlist" needed somewhere to go (decision P3). |
| Example tutor cards | Static HTML | The shared `PathTutorCard` component with static, labelled example data | The app's Browse page moves to the same card in M3. |

## Found and fixed on the way (not in the handoff)

- **Fonts were never loading in the app.** `--font-heading` and `--font-body` were defined on `:root` as
  `var(--font-archivo)` / `var(--font-barlow)`. next/font defines those variables on `<body>`, so at `:root` they
  didn't exist yet, and every page fell back to system fonts. The tokens are now also resolved on `body`
  (`src/app/globals.css`). This changes how the whole app looks, for the better (Archivo and Barlow as designed).
- **`robots.txt` blocked `/pricing`** from search engines; it now allows `/pricing` and `/waitlist`.
- **The focus ring** is now 3px ink with a 2px offset everywhere. It was 2px gold, which is hard to see on cream.

## Promises the site makes that the app doesn't keep yet

The pages describe the finished v2 product. These parts arrive in later milestones:
- **Library sessions** (landing, independent card and How it works): booking at a library and check-in come in **M4**.
- **Check-ins** (For schools: "Both students check in", "when both students checked in"): **M4**, with the staff
  session-log columns in **M6**.
- **Onboarding and Settings** still say independent sessions are "online only" until **M2** rewrites those steps.

Ship the public site with M4, or remove those lines until then. Production also needs `INDEPENDENT_PATH=on` (see the
launch checklist in PLAN.md §8) for variant A and Pricing.
