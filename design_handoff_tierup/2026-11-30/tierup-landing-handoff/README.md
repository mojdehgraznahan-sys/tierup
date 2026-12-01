# TierUp public site handoff: landing page, For schools, Pricing

| File | What it is |
|---|---|
| `index.html` | Landing page, variant A (both paths). A real responsive page that switches from phone to desktop at 760px. |
| `index-school-only.html` | Landing page, variant B: school path only, for while the paid path is switched off. |
| `for-schools.html` | For schools page. |
| `pricing.html` | Pricing page. |
| `TierUp Landing - Design Board.html` | Every page at 375px and 1280px side by side, with a first-screen marker on the phone frames. Opens offline. |
| `SPEC.md` | Product facts and copy rules, brand system and logo, layout, every section, variant B, For schools, Pricing, what changed compared with the app handoff, and open questions. |
| `PROMPTS.md` | Five prompts for Claude Code: plan → tokens and components → landing (A/B) → For schools and Pricing → accessibility, performance and visual QA. |

The pages are static HTML (plus one small script for the phone menu), so they open in any browser, and they link to each other. Fonts load from Google Fonts when online and fall back to system fonts offline.

Start with `PROMPTS.md`, Prompt 1.
