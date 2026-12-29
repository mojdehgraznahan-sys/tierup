# TierUp Reels: one a day for a week

Seven story Reels, 26–41 s each, vertical 1080×1920, with voiceover and captions burned in. Each one has a different
subject, problem and narrator, and together they cover both paths (at school, and online or at a library), the
tutor's side and a parent's view. Everyone in them is a made-up demo name.

| Day | Video | Story | Narrator · how they meet |
|---|---|---|---|
| 1 | [tierup-reel-story.mp4](01-algebra-1147pm/tierup-reel-story.mp4) | Algebra · stuck at 11:47 PM the night before a test | Jordan, learner · school, lunch |
| 2 | [02-chemistry-lab.mp4](02-chemistry-lab/02-chemistry-lab.mp4) | Lab partner moved schools (Chemistry) | Ava, a 10th grader · School path: a teacher-approved tutor at lunch |
| 3 | [03-spanish-online.mp4](03-spanish-online/03-spanish-online.mp4) | Freezes in Spanish, no rides (Spanish, online) | Mateo, a 10th grader · Independent path: a volunteer tutor on Google Meet |
| 4 | [04-tutor-service-hours.mp4](04-tutor-service-hours/04-tutor-service-hours.mp4) | 8 of 40 service hours (tutor's side, Calculus) | Dev, a senior who tutors · School path: earns service hours tutoring at lunch |
| 5 | [05-biology-new-school.mp4](05-biology-new-school/05-biology-new-school.mp4) | New school, three units behind (Biology) | Kai, a 10th grader who just transferred · School path: library after school |
| 6 | [06-parent-english-library.mp4](06-parent-english-library/06-parent-english-library.mp4) | A parent's view: essays covered in red (English, public library) | A mom of a 9th grader · Independent path: public library, check-ins, approves every booking |
| 7 | [07-physics-athlete.mp4](07-physics-athlete/07-physics-athlete.mp4) | Benched unless the grade comes up (Physics, athlete) | Marcus, an 11th grader on the basketball team · School path: lunch is his only free time |

**Each folder also has:** `cover.png` (Day 1: `tierup-reel-story-cover.png`) to set as the Reel's cover, and
`script.md` with the script, the shot list and the caption.

## Posting tips
- **When:** after school (3–5 pm) or in the evening (7–9 pm), when students scroll.
- **Sound:** add a trending sound in Instagram at low volume under the voice. Reels with trending audio reach more
  people.
- **Cover:** pick the `cover` image when you upload, so your grid looks consistent.
- **Link in bio:** every video ends with "Link in bio →", so keep the sign-up link there all week.
- **Replies:** pin a comment asking "What subject should we do next?" to get people talking.

## Captions (ready to paste)

### Day 1 · Algebra · stuck at 11:47 PM the night before a test

it's 11:47 pm and the test is friday 😭 then my friend said "just use TierUp"…

Free tutoring at school, with tutors your teachers approved. Good at a subject? Tutor on TierUp and earn service hours. 📚✅
🔗 Link in bio

#PeerTutoring #ServiceHours #HighSchool #StudyTok #Algebra #StudentsHelpingStudents

### Day 2 · Lab partner moved schools (Chemistry)

when your lab partner moves away the week the lab report is due 🧪😭

TierUp has tutors at your school, approved by your teachers, free at lunch. Good at chem? Tutor and earn service hours.
🔗 Link in bio

#Chemistry #Stoichiometry #PeerTutoring #ServiceHours #HighSchool #StudyTok

### Day 3 · Freezes in Spanish, no rides (Spanish, online)

can read Spanish ✅ can SPEAK Spanish ❌ 😭

No rides? No problem. TierUp tutors meet online on a private Google Meet link, and lots of them volunteer for free. Your parent approves every booking.
🔗 Link in bio

#Spanish #LearnSpanish #PeerTutoring #HighSchool #StudyTok

### Day 4 · 8 of 40 service hours (tutor's side, Calculus)

8 service hours down, 32 to go 😬 and every weekend is taken.

On TierUp you tutor at school, at lunch, in a subject your teacher approved you for. Every session is logged for your teacher to sign off.
🔗 Link in bio

#ServiceHours #NHS #Calculus #PeerTutoring #SeniorYear #HighSchool

### Day 5 · New school, three units behind (Biology)

transferring mid-year: new school, zero friends, and bio is 3 units ahead 🫠

TierUp shows you tutors at your new school, approved by your teachers. Free, after school, in the library. Sometimes you find a friend too.
🔗 Link in bio

#NewSchool #Biology #PeerTutoring #HighSchool #StudyTok

### Day 6 · A parent's view: essays covered in red (English, public library)

Parents: he won't listen to you, but he'll listen to a senior. 📝

On TierUp, under-18s need a parent to approve every booking. Tutors are approved by TierUp, they meet only in public places like the library, and you can see when they both check in.
🔗 Link in bio

#Parenting #HighSchoolParents #EnglishClass #Tutoring #PeerTutoring

### Day 7 · Benched unless the grade comes up (Physics, athlete)

practice till 6, games on Friday, and a D in physics 😬🏀

TierUp only shows tutors who are free when you are, like lunch. Free, at school, with tutors your teachers approved.
🔗 Link in bio

#StudentAthlete #Physics #PeerTutoring #HighSchool #StudyTok

## Changing a video
Each Reel (days 2–7) is built from `story.json`: the narration (caption text and what the voice says) and the scenes.
To change wording or the voice, edit it and run, from this folder:

```
python3 engine/build.py 02-chemistry-lab            # the full video
python3 engine/build.py 02-chemistry-lab --stills   # just a still of each scene, to check layout
```

It needs Kokoro (the voice) and ffmpeg, which were set up in a temporary folder for this session. Ask Claude to set
them up again if they're gone. Voices used: `af_bella`, `am_puck`, `am_michael`, `af_aoede`, `af_sarah`, `am_fenrir`
(and `af_heart` on Day 1).
