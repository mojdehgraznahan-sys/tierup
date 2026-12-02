# TierUp handoff: volunteer, paid directly, or paid with Stripe

Independent tutors **start as volunteers**. They can add **paid tutoring** with an hourly rate, paid **directly between families** (no setup; learners pay TierUp a $1 booking fee) and/or **through TierUp with Stripe** (optional). Stripe setup never blocks the other two. The school path doesn't change.

This package replaces the earlier "paid or volunteer" handoff.

| File | What it is |
|---|---|
| `FEATURE_SPEC.md` | The three offerings, the tutor and learner experiences, the safety rules for direct payment, Trust & Safety, Stripe age requirements, the data model, server rules, public site copy and open questions. |
| `PROMPTS.md` | Six prompts for Claude Code: plan → data model and server rules → tutor side → learner side → safety, Trust & Safety and public site → end-to-end tests and visual QA. |
| `TierUp Prototype.html` | The full clickable prototype. It opens offline. Set Path to **Independent** in the header. |
| `TierUp Wireframes.html` | All wireframes. This feature is round 2, group 05 (2n, 2o, 2p). |
| `index.html`, `index-school-only.html`, `for-schools.html`, `pricing.html` | The public pages: responsive static HTML that link to each other. |
| `TierUp Landing - Design Board.html` | The public pages at 375px and 1280px side by side. |

Copy this folder into the repo as `design_handoff_tierup/offerings/` and start with `PROMPTS.md`, Prompt 1.
