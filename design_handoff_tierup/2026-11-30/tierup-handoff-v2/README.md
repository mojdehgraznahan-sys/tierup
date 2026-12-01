# TierUp handoff v2: school path, independent path, tutor profile step

| File | What it is |
|---|---|
| `TierUp Prototype.html` | The clickable prototype, and the source of truth for UI and behavior. It opens offline in any browser because React is bundled inside the file. It uses Google Fonts when online and falls back to system fonts offline. Use the header's **Path** switch (School / Independent) and **Role** switch (Student / Tutor / Staff). |
| `TierUp Wireframes.html` | The low-fidelity options as one static page. Round 1 (1a–1ag) is the school path; 1ae–1ag are the new tutor profile builder. Round 2 (2a–2m) is the independent path. |
| `SPEC.md` | What changed: the two paths, onboarding per role and path, the profile step, booking, check-in, payments, staff, data model, server rules and open questions. |
| `PROMPTS.md` | Eight prompts to paste into Claude Code, one at a time. Prompt 1 only writes a plan for your review; prompts 2–8 build it milestone by milestone. |

## The short version
- **School path:** free, in person **at school only** (library, learning commons, approved classrooms). Teachers approve tutors per subject and sign off service hours.
- **Independent path:** no school or teacher approval. Tutors are ID-verified, set an hourly rate and get paid. Sessions happen **online on Google Meet** or **in person at a public library**.
- **New onboarding step for both paths:** tutors **create their profile** (photo, headline, about, how they teach, optional intro video), with a live preview.

Start with `PROMPTS.md`, Prompt 1.
