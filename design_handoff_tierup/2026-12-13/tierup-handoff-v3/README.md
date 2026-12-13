# TierUp handoff v3: tutor offerings, plus ratings and reviews

This package covers everything designed so far that's newer than the v2 app handoff and the landing handoff:
- **Part A: how independent tutors offer and get paid.** Volunteer by default; optional paid tutoring paid directly between families ($1 TierUp booking fee) and/or through TierUp with Stripe. Stripe never blocks the other two.
- **Part B: learner ratings and reviews.** Optional 1–5 stars, an optional comment and optional quick tags after a confirmed session. They show on the tutor's profile. Both paths.

It replaces the earlier "paid or volunteer" and "offerings" packages.

| File | What it is |
|---|---|
| `README.md` | This file. |
| `SPEC_OFFERINGS.md` | Part A spec: the three offerings, the tutor and learner experiences, direct-payment safety rules, Stripe age requirements, data model, server rules, public copy, open questions. |
| `PROMPTS_OFFERINGS.md` | Part A: six prompts for Claude Code. |
| `SPEC_REVIEWS.md` | Part B spec: the review popup, rules, profile display, data model, server rules, open questions. |
| `PROMPTS_REVIEWS.md` | Part B: four prompts for Claude Code. |
| `TierUp Prototype.html` | The full clickable prototype with both features. It opens offline. Use the header's Path and Role switches. |
| `TierUp Wireframes.html` | All wireframes. Part A is round 2, group 05 (2n–2p); Part B is round 3 (3a–3d). |
| `index.html`, `index-school-only.html`, `for-schools.html`, `pricing.html` | The public pages (responsive static HTML). |
| `TierUp Landing - Design Board.html` | The public pages at 375px and 1280px side by side. |

## How to use it
1. Copy this folder into the repo as `design_handoff_tierup/v3/`. Delete any older `volunteer/` or `offerings/` folders. Keep `v2/` and `landing/`.
2. Run `PROMPTS_OFFERINGS.md` prompt by prompt, starting with Prompt 1 (plan only). Skip prompts whose work is already in the repo.
3. Then run `PROMPTS_REVIEWS.md`, starting with its Prompt 1 (plan only).
4. Answer the open questions in each spec before you approve each plan.
