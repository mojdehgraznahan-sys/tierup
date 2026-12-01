# TierUp public site: prompts for Claude Code

Paste these into Claude Code one at a time, from the repo root. Prompt 1 only plans. Review `PLAN.md`, answer its questions, then paste prompt 2, and so on.

**Setup:** copy this folder into the repo as `design_handoff_tierup/landing/`.

---

## Prompt 1: Read and plan (no code yet)

```
We're building TierUp's public marketing pages: a teen-first landing page with two clearly separate paths (School, which is free, and Independent, which is paid), plus For schools and Pricing pages.

Read, in this order:
1. design_handoff_tierup/landing/SPEC.md (the source of truth: product facts, copy rules, brand system, sections, variant B, open questions)
2. Open these in a browser at 375px and 1280px wide: design_handoff_tierup/landing/index.html, index-school-only.html, for-schools.html and pricing.html. Their markup, copy and CSS are the design. Also open "TierUp Landing - Design Board.html" to see every page side by side.
3. The v2 app handoff, if it's in the repo (design_handoff_tierup/v2/), for the app's tutor cards and tokens. SPEC.md §7 lists where the facts changed.

Then look at the codebase and write PLAN.md:
- Where these pages live. If there's a Next.js app, use the App Router routes /, /for-schools and /pricing, statically rendered.
- Design tokens: put the colors, fonts, radius, focus ring and the blueprint corner motif in one place (CSS variables plus a Tailwind theme extension if Tailwind is used). List each token.
- The component breakdown: SiteHeader (with the mobile menu), Logo (inline SVG), PathCard (variant gold|pink), SubjectStrip, TutorCard (shared with the app's Browse page), HowItWorksColumn, ParentsSection, SiteFooter, BlueprintCard, PriceBreakdown.
- How INDEPENDENT_PATH_ENABLED switches between variant A and variant B on the server, with no layout gaps.
- How Pricing calculates its example from config: service fee 1.50, platform fee 10%, minimum rate 10.
- Fonts: self-host them with next/font or link Google Fonts (recommend one).
- How you'll check the result against the reference HTML: visual diff at 375 and 1280, plus accessibility checks.
- The open questions from SPEC.md §8, plus your own.

Don't write code yet. Stop and wait for my review.
```

---

## Prompt 2: Tokens, logo and shared components

```
Implement the foundation from PLAN.md.

- Design tokens exactly as in SPEC.md §2. Gold and pink 500 are for fills only; text uses 700/800. Archivo 800 at 112% width for headings, Barlow for body, Barlow Condensed 700 only inside the logo.
- Logo component: inline SVG of the Climber mark (the path and circle coordinates are in SPEC.md §2) plus the wordmark "Tier" + pink "Up" and the "Team Up, TierUp" tagline. Props: size (sm = 34px, md = 44px). The mark is aria-hidden; the link's label is "TierUp, home".
- BlueprintCard: a wrapper that renders the four "+" corner marks, as .blueprint / .corner do in the reference CSS.
- Button: primary-gold, primary-pink (pink 700 with light text), outline-gold, outline-pink, outline-ink. At least 44px tall. Visible focus: a 3px ink outline with a 2px offset.
- TutorCard: build it once and export it for the app's Browse page. Fields: initials, name, meta line, price ("Free" or "$X/hr"), headline, subjects, and tags (Teacher-approved in gold, ID-verified in pink, plus a neutral format tag). The top border uses the path color.
- SiteHeader with the phone menu (button with aria-expanded and aria-controls; it closes on Escape and on link click) and SiteFooter.
- A /dev/components page (or Storybook, if the repo uses it) showing every component in both path colors.
```

---

## Prompt 3: Landing page with variants A and B

```
Build / from the reference index.html (variant A) and index-school-only.html (variant B).

- Sections in order, per SPEC.md §4. Copy is exact; don't change wording. Variant B rules are in SPEC.md §4.
- INDEPENDENT_PATH_ENABLED (read on the server):
  - Off: remove the pink path card, Arun's card, the pink How it works column and the payments point for parents, and drop ", or go independent".
  - The layout closes up as in the reference: the full-width gold card has text and buttons side by side on desktop, the school steps sit in a row, and the tutor grid has 2 columns.
- Layout:
  - Phone first. The switch to desktop is at 760px (a media query is fine in production).
  - Phone: the headline fits in at most 3 lines at 375px, and the first path card starts above 667px.
  - The subject strip scrolls sideways on phones, inside a focusable region with an aria-label.
  - The hero notes on desktop are decorative (aria-hidden).
- Buttons link to the real routes if they exist, else to placeholders:
  - Get help: /signup?role=learner&path=school
  - Tutor for service hours: /signup?role=tutor&path=school
  - Find a tutor: /signup?role=learner&path=independent
  - Tutor for pay: /signup?role=tutor&path=independent
  - Join the waitlist: /waitlist
  - Log in: /login
- Metadata: a title and description from the reference <head>, plus Open Graph tags. Use no people photos in OG images either; a logo-on-cream card is fine.
- Tests: snapshot both variants, and a Playwright check that variant B contains no "Independent", "Google Meet" or "$" text.
```

---

## Prompt 4: For schools and Pricing

```
Build /for-schools and /pricing from the reference for-schools.html and pricing.html, reusing the components from prompt 2.

- For schools: the copy is exact. Make sure nothing on the page mentions online sessions or Google Meet, and add a test for it. "Talk to us" and "Bring TierUp to your school" go to /contact-school (stub it if it doesn't exist). The example session log card on desktop stays labelled "Example".
- Pricing:
  - Build PriceBreakdown from config: rate 20, minutes 60, service fee 1.50, platform fee 10%. The output must be price $20.00, service fee $1.50, total $21.50, tutor receives $18.00. Unit-test the math, including the 30-minute case.
  - Rules list exactly as in the reference.
  - While INDEPENDENT_PATH_ENABLED is off, follow my answer to the open question.
```

---

## Prompt 5: Accessibility, performance and the final comparison

```
Final pass.

- Accessibility:
  - Run axe on all pages at 375 and 1280. Fix everything.
  - Contrast is at least 4.5:1 for body text and tag text; check the gold and pink tags and small lines.
  - Tab through each page: every button and link shows the focus ring, the menu works from the keyboard, and there are no focus traps.
  - Path cards are told apart by their titles and tags, not only color.
- Performance: Lighthouse mobile ≥ 95 for performance, accessibility and SEO. Fonts preload with font-display: swap. No layout shift from fonts or the menu.
- Visual comparison: screenshot every page at 375×667 and 1280×900 next to the reference HTML files, and write QA.md with any differences. Fix them, or explain why each one is intentional.
- Copy audit:
  - Grep the rendered pages for "online", "Google Meet", "home" and "$". Confirm each one appears only where SPEC.md §1 allows.
  - Confirm no sentence outside "For parents" describes both paths.
```
