// Seeds the catalog (64 DMV schools, 80 courses, Fairfax County libraries) and a demo world that
// mirrors the v2 prototype:
// - School path (in person at school): Alex P. (learner) and tutors Maya, Dev, Lena and Priya at
//   "Lincoln High School (Demo)", with their teachers. Grant High School (Demo) has a teacher only.
// - Independent path (Google Meet or a public library), offerings as in the 2026-12-02 prototype: Arun volunteers
//   and is paid $18/hr directly or through Stripe; Theo is paid $22/hr directly only; Rosa only volunteers; Sam
//   volunteers and is paid $15/hr directly.
//   Maya also tutors independently and Alex also learns there, so both paths can be demoed.
// Every tutor has a complete profile per path (Jon, still waiting for approval, doesn't).
// Dates are relative to when the seed runs, so upcoming sessions always land next week.
// Run: npm run db:seed   (WIPES and recreates all data; local databases only)
// For production use `npm run db:seed:catalog` instead.
import { PrismaClient, type Format, type Path, type Role, type TeachingStyle } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { DEFAULT_SLOTS as SLOTS, seedCatalog } from "./catalog";

/** The prototype's school spaces. */
const SPACES = ["Library", "Learning commons", "Room 204 (Math)", "Room 112 (Science)"];
import { slotInstant, weekStart } from "../../src/lib/time";
import { windowsFromBlocks } from "../../src/lib/windows";
import { profileCompleteness } from "../../src/lib/tutor-profile";
import { reviewerLabel } from "../../src/lib/review";
import { encrypt } from "../../src/server/crypto";

// Refuse to wipe anything but a local database.
const host = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();
if (!["localhost", "127.0.0.1", "::1"].includes(host) && process.env.ALLOW_DEMO_SEED !== "true") {
  console.error(`Refusing to wipe and demo-seed a non-local database (${host || "unknown host"}).`);
  console.error("Use `npm run db:seed:catalog` for production, or set ALLOW_DEMO_SEED=true for a throwaway preview database.");
  process.exit(1);
}

const db = new PrismaClient();

/** A review of a session that happened (handoff v3: the outcome is on the session; Review holds only reviews). */
async function seedReview(sessionId: string, r: { stars?: number | null; tags?: string[]; comment?: string | null }) {
  const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId }, include: { learner: true, subject: true } });
  const at = new Date(s.startsAt.getTime() + s.durationMin * 60000);
  await db.review.create({
    data: {
      sessionId, learnerId: s.learnerId, tutorId: s.tutorId, path: s.path, stars: r.stars ?? null, tags: r.tags ?? [], comment: r.comment ?? null,
      reviewerLabel: reviewerLabel(s.learner.grade, s.subject.name, at), createdAt: at,
    },
  });
}
const DAY = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5 } as const;
const TIME = { "7:30": 450, "12:10": 730, "3:30": 930, "4:30": 990, "7:00": 1140 } as const;
type SlotKey = `${keyof typeof DAY}-${keyof typeof TIME}`;

const token = () => randomBytes(24).toString("base64url");
const fakeMeet = () => {
  const l = "abcdefghijkmnopqrstuvwxyz";
  const r = (n: number) => Array.from({ length: n }, () => l[Math.floor(Math.random() * l.length)]).join("");
  return `https://meet.google.com/${r(3)}-${r(4)}-${r(3)}`;
};

async function wipe() {
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  }
  // Demo report numbers start where the prototype's do ("Report #31").
  await db.$executeRawUnsafe(`ALTER SEQUENCE "Report_number_seq" RESTART WITH 31`);
}

async function main() {
  await wipe();

  // ── Catalog (same code path production uses) ──
  await seedCatalog(db);
  const subjects = new Map((await db.subject.findMany()).map((s) => [s.name, s.id]));
  const subj = (name: string) => {
    const id = subjects.get(name);
    if (!id) throw new Error(`Unknown subject ${name}`);
    return id;
  };

  // ── Demo schools ──
  const mkDemoSchool = (name: string, domain: string) =>
    db.school.create({
      data: {
        name,
        staffEmailDomains: [domain],
        state: "DC",
        city: "Washington",
        active: true,
        isDemo: true,
        approvedSpaces: SPACES,
        slots: { create: SLOTS.map((slot, i) => ({ ...slot, sortOrder: i })) },
      },
      include: { slots: true },
    });
  const lincoln = await mkDemoSchool("Lincoln High School (Demo)", "lincoln-hs.test");
  const grant = await mkDemoSchool("Grant High School (Demo)", "grant-hs.test");
  const slotId = (school: typeof lincoln, minute: number) => school.slots.find((s) => s.startMinute === minute)!.id;

  // ── People ──
  type Person = {
    key: string;
    name: string;
    school: typeof lincoln;
    roles: Role[];
    grade?: number;
    bio?: string;
    formats?: Format[];
    spaces?: string[];
    avail?: SlotKey[];
    consent?: "approved" | "pending";
    profile?: { headline: string; styles: TeachingStyle[] };
  };
  const people: Person[] = [
    // Staff (teachers)
    { key: "ortiz", name: "Ms. Ortiz", school: lincoln, roles: ["staff"] },
    { key: "kim", name: "Mr. Kim", school: lincoln, roles: ["staff"] },
    { key: "abara", name: "Ms. Abara", school: lincoln, roles: ["staff"] },
    { key: "duarte", name: "Ms. Duarte", school: lincoln, roles: ["staff"] },
    { key: "hale", name: "Mr. Hale", school: grant, roles: ["staff"] },
    // School tutors (the prototype's TUTORS): in person at school only.
    {
      key: "maya", name: "Maya R.", school: lincoln, roles: ["tutor"], grade: 12, formats: ["in_person"], consent: "approved",
      spaces: ["Library", "Room 204 (Math)"],
      profile: { headline: "I'll make Algebra make sense.", styles: ["uses_homework", "step_by_step", "practice_quizzes"] },
      bio: "I struggled with Algebra in 9th grade and figured out how to make it click. I like working through your actual homework instead of reteaching the whole chapter.",
      avail: ["Mon-3:30", "Tue-12:10", "Tue-3:30", "Wed-4:30", "Thu-12:10", "Fri-3:30"],
    },
    {
      key: "dev", name: "Dev P.", school: lincoln, roles: ["tutor"], grade: 11, formats: ["in_person"], consent: "approved",
      spaces: ["Learning commons"],
      profile: { headline: "Calc before the quiz, not after.", styles: ["test_prep", "practice_problems"] },
      bio: "Calc nerd. Best for a focused lunch session the day before a quiz.",
      avail: ["Mon-12:10", "Wed-12:10", "Wed-3:30", "Thu-3:30"],
    },
    {
      key: "lena", name: "Lena T.", school: lincoln, roles: ["tutor"], grade: 11, formats: ["in_person"], consent: "approved",
      spaces: ["Room 112 (Science)", "Library"],
      profile: { headline: "Stoichiometry without the tears.", styles: ["visual", "step_by_step"] },
      bio: "Lab reports and stoichiometry are my thing. I'll help you set up the problem before you touch the calculator.",
      avail: ["Mon-12:10", "Fri-3:30", "Fri-12:10", "Tue-4:30"],
    },
    {
      key: "priya", name: "Priya S.", school: lincoln, roles: ["tutor"], grade: 12, formats: ["in_person"], consent: "approved",
      spaces: ["Library", "Room 112 (Science)"],
      profile: { headline: "AP Bio 5. Fluent in Spanish.", styles: ["practice_quizzes", "patient_beginners"] },
      bio: "AP Bio 5 and fluent in Spanish. Happy to quiz you before tests, in English or en español.",
      avail: ["Tue-12:10", "Thu-12:10", "Wed-3:30", "Mon-4:30"],
    },
    // Waiting for teacher approval, with an unfinished profile (not listed).
    {
      key: "jon", name: "Jon M.", school: lincoln, roles: ["tutor"], grade: 11, formats: ["in_person"], consent: "pending",
      spaces: ["Library"], avail: ["Tue-3:30", "Thu-3:30"],
    },
    // Learners
    {
      key: "alex", name: "Alex P.", school: lincoln, roles: ["learner"], grade: 10, formats: ["in_person"], consent: "approved", spaces: ["Library"],
      avail: ["Mon-3:30", "Tue-12:10", "Tue-3:30", "Wed-7:00", "Thu-12:10", "Thu-4:30", "Thu-7:00", "Fri-3:30", "Fri-4:30", "Mon-7:00", "Wed-3:30"],
    },
    { key: "jordan", name: "Jordan L.", school: lincoln, roles: ["learner"], grade: 9, formats: ["in_person"], consent: "approved", avail: ["Wed-12:10"] },
    { key: "casey", name: "Casey M.", school: lincoln, roles: ["learner"], grade: 11, formats: ["in_person"], consent: "approved", avail: ["Thu-3:30"] },
    { key: "riley", name: "Riley S.", school: lincoln, roles: ["learner"], grade: 10, formats: ["in_person"], consent: "approved", avail: ["Fri-3:30"] },
    { key: "samw", name: "Sam W.", school: lincoln, roles: ["learner"], grade: 10, formats: ["in_person"], consent: "approved", avail: ["Fri-12:10"] },
  ];

  const users: Record<string, { id: string; email: string }> = {};
  for (const p of people) {
    const slug = p.name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "");
    const domain = p.school === lincoln ? "lincoln-hs.test" : "grant-hs.test";
    const user = await db.user.create({
      data: {
        name: p.name,
        email: `${slug}@${domain}`,
        emailVerified: new Date(),
        roles: p.roles,
        schoolId: p.school.id,
        grade: p.grade,
        bio: p.bio,
        formats: p.formats ?? [],
        schoolSpaces: p.spaces ?? [],
        onboardedAt: new Date(),
        availability: p.avail
          ? {
              create: p.avail.map((k) => {
                const [d, t] = k.split("-") as [keyof typeof DAY, keyof typeof TIME];
                return { weekday: DAY[d], slotId: slotId(p.school, TIME[t]) };
              }),
            }
          : undefined,
        consent: p.consent
          ? {
              create: {
                parentEmail: `parent.${slug}@example.com`,
                token: token(),
                status: p.consent,
                decidedAt: p.consent === "approved" ? new Date() : null,
              },
            }
          : undefined,
        tutorStatus: p.roles.includes("tutor") ? { create: {} } : undefined,
      },
    });
    users[p.key] = user;
  }
  const U = (key: string) => users[key].id;

  // ── Tutor subjects (per-subject teacher approval) ──
  const tutorSubjects: [tutor: string, subject: string, endorser: string, status: "approved" | "pending", grade: string][] = [
    ["maya", "Algebra II", "ortiz", "approved", "A"],
    ["maya", "Precalculus", "ortiz", "approved", "A"],
    ["maya", "Physics", "ortiz", "pending", "A−"],
    ["dev", "Calculus", "kim", "approved", "A"],
    ["dev", "Algebra II", "kim", "approved", "A"],
    ["lena", "Algebra II", "abara", "approved", "A"],
    ["lena", "Chemistry", "abara", "pending", "B+"],
    ["priya", "Biology", "duarte", "approved", "A"],
    ["priya", "Spanish", "duarte", "approved", "A"],
    ["jon", "Spanish", "duarte", "pending", "A"],
  ];
  for (const [t, s, e, status, courseGrade] of tutorSubjects) {
    await db.tutorSubject.create({
      data: {
        tutorId: U(t),
        subjectId: subj(s),
        endorserId: U(e),
        endorserEmail: users[e].email,
        status,
        courseGrade,
        decidedAt: status === "approved" ? new Date() : null,
        decidedById: status === "approved" ? U(e) : null,
      },
    });
  }

  // Learner subjects
  for (const s of ["Algebra II", "Biology", "Chemistry", "Spanish"]) {
    await db.learnerSubject.create({ data: { userId: U("alex"), subjectId: subj(s) } });
  }

  // Everyone above is on the school path.
  for (const p of people) {
    for (const role of p.roles.filter((r) => r === "learner" || r === "tutor")) {
      await db.pathProfile.create({ data: { userId: U(p.key), role, path: "school" } });
    }
  }

  // Tutor profiles (SPEC §3). Completeness uses the same rule the app does.
  async function tutorProfile(userId: string, path: Path, f: { displayName: string; headline?: string; bio?: string; styles?: TeachingStyle[]; locationText?: string }) {
    const fields = { displayName: f.displayName, headline: f.headline ?? null, bio: f.bio ?? null, teachingStyles: f.styles ?? [], locationText: f.locationText ?? null };
    await db.tutorProfile.create({ data: { userId, path, ...fields, completeness: profileCompleteness(fields, path) } });
  }
  for (const p of people.filter((x) => x.roles.includes("tutor"))) {
    await tutorProfile(U(p.key), "school", { displayName: p.name, headline: p.profile?.headline, bio: p.bio, styles: p.profile?.styles });
  }

  // ── Independent path: no school, no teacher approval; paid, on Google Meet or at a public library ──
  const yearsAgo = (y: number) => new Date(Date.UTC(new Date().getUTCFullYear() - y, 2, 14));
  const library = async (name: string) => (await db.publicPlace.findFirstOrThrow({ where: { name } })).id;
  type Independent = {
    key: string; name: string; role: "learner" | "tutor"; grade: number | null; born: Date; city: string; region: string; timeZone: string;
    bio?: string; rateCents?: number; subjects: [string, number?][];
    /** Offerings: volunteer (default on), paid directly and/or through Stripe (Stripe ready when on). */
    offers?: { volunteer: boolean; direct?: boolean; stripe?: boolean; instructions?: string };
    formats?: Format[]; libraries?: string[]; profile?: { headline: string; styles: TeachingStyle[] };
  };
  const independents: Independent[] = [
    {
      key: "arun", name: "Arun K.", role: "tutor", grade: null, born: yearsAgo(19), city: "Oakton", region: "VA", timeZone: "America/New_York",
      bio: "Engineering freshman. I tutored all through high school and I still remember what confused me. Evenings online work best.",
      rateCents: 1800, offers: { volunteer: true, direct: true, stripe: true, instructions: "Venmo @arun-k-tutoring, or Zelle to arun.k@example.com" },
      subjects: [["Calculus"], ["Physics"], ["Algebra II"]], formats: ["online", "in_person"], libraries: ["Oakton Library"],
      profile: { headline: "Physics and calc, explained like a friend would.", styles: ["visual", "practice_problems", "test_prep"] },
    },
    {
      key: "rosa", name: "Rosa L.", role: "tutor", grade: 12, born: yearsAgo(17), city: "Fairfax", region: "VA", timeZone: "America/New_York",
      bio: "Native speaker and AP Spanish 5. I volunteer because a senior did this for me. We'll talk in Spanish and fix the grammar as we go.",
      offers: { volunteer: true }, subjects: [["Spanish"], ["Biology"]], formats: ["online"],
      profile: { headline: "Conversación first, grammar second.", styles: ["patient_beginners", "practice_quizzes"] },
    },
    {
      key: "theo", name: "Theo B.", role: "tutor", grade: 11, born: yearsAgo(17), city: "Vienna", region: "VA", timeZone: "America/New_York",
      bio: "I like breaking a hard problem into three easy ones. Happy to meet at the library on weekdays after school.",
      rateCents: 2200, offers: { volunteer: false, direct: true, instructions: "Zelle to the Bauer family (bauer.family@example.com), or cash at the session" },
      subjects: [["Chemistry"], ["Algebra II"], ["Precalculus"]], formats: ["online", "in_person"],
      libraries: ["Patrick Henry Library", "Oakton Library"],
      profile: { headline: "Chem and math, one problem at a time.", styles: ["step_by_step", "uses_homework"] },
    },
    {
      key: "sam", name: "Sam K.", role: "tutor", grade: 12, born: yearsAgo(18), city: "McLean", region: "VA", timeZone: "America/New_York",
      bio: "Future pre-med. I draw a lot of diagrams, so bring paper, or we'll share a whiteboard on Meet.",
      rateCents: 1500, offers: { volunteer: true, direct: true, instructions: "Venmo @sam-k-mclean, or cash at the session" },
      subjects: [["Biology"], ["Chemistry"]], formats: ["in_person", "online"], libraries: ["Dolley Madison Library"],
      profile: { headline: "Future pre-med. I draw a lot of diagrams.", styles: ["visual"] },
    },
    { key: "taylorw", name: "Taylor W.", role: "learner", grade: 11, born: yearsAgo(16), city: "Fairfax", region: "VA", timeZone: "America/New_York", subjects: [["Algebra II"], ["Calculus"]] },
  ];
  async function setUpIndependentTutor(
    userId: string,
    slug: string,
    p: { rateCents?: number; offers: NonNullable<Independent["offers"]>; minor: boolean; formats: Format[]; libraries: string[]; email: string },
  ) {
    // Listed (ID check done) with the prototype's offerings. Stripe-paid tutors have a ready payout account
    // (held by a parent under 18); directly paid ones have payment instructions (entered by a parent under 18).
    const paid = !!(p.offers.direct || p.offers.stripe);
    await db.independentTutorProfile.create({
      data: {
        tutorId: userId, idVerificationStatus: "verified", idVerificationRef: `vs_demo_${slug}`, formats: p.formats,
        volunteerOn: p.offers.volunteer, paidOn: paid, payDirectOn: paid ? !!p.offers.direct : true, payStripeOn: !!p.offers.stripe,
        baseRateCents: paid ? p.rateCents : null,
        ...(p.offers.stripe
          ? { payoutProvider: "stripe_bank" as const, payoutAccountRef: `acct_demo_${slug}`, payoutsEnabled: true, payoutLast4: "4821", payoutHolder: p.minor ? "parent" : "tutor" }
          : {}),
      },
    });
    if (p.offers.direct && p.offers.instructions) {
      await db.directPayInstructions.create({
        data: { tutorId: userId, ciphertext: encrypt(p.offers.instructions), setBy: p.minor ? "parent" : "tutor", setByEmail: p.minor ? `parent.${p.email}` : p.email },
      });
    }
    for (const name of p.libraries) await db.tutorPlace.create({ data: { tutorId: userId, publicPlaceId: await library(name) } });
  }
  for (const p of independents) {
    const slug = p.name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "");
    const minor = p.born > yearsAgo(18);
    const user = await db.user.create({
      data: {
        name: p.name, email: `${slug}@independent.test`, emailVerified: new Date(), roles: [p.role], grade: p.grade, bio: p.bio,
        birthDate: p.born, city: p.city, region: p.region, timeZone: p.timeZone, formats: p.formats ?? ["online"],
        availabilityBlocks: ["after_school", "evening", "weekend"], onboardedAt: new Date(),
        windows: { create: windowsFromBlocks(["after_school", "evening", "weekend"]) },
        paths: { create: { role: p.role, path: "independent" } },
        consent: minor
          ? { create: { parentEmail: `parent.${slug}@example.com`, token: token(), status: "approved", decidedAt: new Date() } }
          : undefined,
        tutorStatus: p.role === "tutor" ? { create: {} } : undefined,
      },
    });
    users[p.key] = user;
    if (p.role === "tutor") {
      await setUpIndependentTutor(user.id, slug, {
        rateCents: p.rateCents, offers: p.offers ?? { volunteer: true }, minor, formats: p.formats ?? ["online"], libraries: p.libraries ?? [], email: user.email,
      });
      await tutorProfile(user.id, "independent", {
        displayName: p.name, headline: p.profile?.headline, bio: p.bio, styles: p.profile?.styles, locationText: `${p.city}, ${p.region}`,
      });
    }
    for (const [name, rateCents] of p.subjects) {
      if (p.role === "tutor") await db.independentTutorSubject.create({ data: { tutorId: user.id, subjectId: subj(name), rateCents } });
      else await db.learnerSubject.create({ data: { userId: user.id, subjectId: subj(name) } });
    }
  }

  // Maya also tutors for pay, and Alex also learns on the independent path (both are 17 or under,
  // with approved parent consent). Each has a second, separate profile.
  await db.user.update({
    where: { id: U("maya") },
    data: { birthDate: yearsAgo(17), city: "Vienna", region: "VA", timeZone: "America/New_York", windows: { create: windowsFromBlocks(["evening", "weekend"]) } },
  });
  await db.pathProfile.create({ data: { userId: U("maya"), role: "tutor", path: "independent" } });
  await setUpIndependentTutor(U("maya"), "maya.r", {
    rateCents: 2000, offers: { volunteer: true, stripe: true }, minor: true, formats: ["online", "in_person"], libraries: ["Patrick Henry Library"], email: users.maya!.email,
  });
  for (const name of ["Algebra II", "Precalculus"]) await db.independentTutorSubject.create({ data: { tutorId: U("maya"), subjectId: subj(name) } });
  await tutorProfile(U("maya"), "independent", {
    displayName: "Maya R.", headline: "Algebra and precalc that finally clicks.", styles: ["uses_homework", "step_by_step"], locationText: "Vienna, VA",
    bio: "Senior at Lincoln. I struggled with Algebra in 9th grade and figured out how to make it click. Evenings online, or Saturdays at Patrick Henry Library.",
  });
  await db.user.update({
    where: { id: U("alex") },
    data: { birthDate: yearsAgo(15), city: "Vienna", region: "VA", timeZone: "America/New_York", windows: { create: windowsFromBlocks(["after_school", "evening"]) } },
  });
  await db.pathProfile.create({ data: { userId: U("alex"), role: "learner", path: "independent" } });

  // ── Sessions ──
  const now = new Date();
  const thisWeek = weekStart(now);
  const weekOffset = (n: number) => new Date(thisWeek.getTime() + n * 7 * 86400000);
  const at = (weeks: number, key: SlotKey) => {
    const [d, t] = key.split("-") as [keyof typeof DAY, keyof typeof TIME];
    return slotInstant(weekOffset(weeks), DAY[d], TIME[t]);
  };

  async function session(opts: {
    learner: string;
    tutor: string;
    subject: string;
    startsAt: Date;
    durationMin?: number;
    /** School sessions are always in person; this picks the space (defaults to the tutor's first). */
    space?: string;
    status?: "confirmed" | "completed";
    confirmed?: boolean;
    messages?: [from: string, body: string][];
    review?: { stars?: number | null; tags?: string[]; comment?: string | null };
    hours?: "logged" | "approved" | "rejected";
    reviewer?: string;
  }) {
    const durationMin = opts.durationMin ?? 45;
    const tutor = people.find((p) => p.key === opts.tutor);
    const location = opts.space ?? tutor?.spaces?.[0] ?? "Library";
    const thread = await db.thread.create({
      data: { learnerId: U(opts.learner), tutorId: U(opts.tutor), subjectId: subj(opts.subject) },
    });
    for (const [i, [from, body]] of (opts.messages ?? []).entries()) {
      await db.message.create({
        data: { threadId: thread.id, senderId: U(from), body, createdAt: new Date(now.getTime() - (60 - i) * 60000) },
      });
    }
    const s = await db.tutoringSession.create({
      data: {
        threadId: thread.id,
        learnerId: U(opts.learner),
        tutorId: U(opts.tutor),
        subjectId: subj(opts.subject),
        startsAt: opts.startsAt,
        durationMin,
        format: "in_person",
        location,
        locationKind: "school_space",
        status: opts.status ?? "confirmed",
        learnerConfirmedAt: opts.confirmed ? new Date(opts.startsAt.getTime() + durationMin * 60000) : null,
        confirmation: opts.confirmed ? "happened" : null,
        confirmedAt: opts.confirmed ? new Date(opts.startsAt.getTime() + durationMin * 60000) : null,
      },
    });
    if (opts.review) await seedReview(s.id, opts.review);
    if (opts.hours) {
      const reviewed = opts.hours !== "logged";
      await db.hourLog.create({
        data: {
          sessionId: s.id,
          tutorId: U(opts.tutor),
          hours: durationMin / 60,
          status: opts.hours,
          reviewedById: reviewed ? U(opts.reviewer ?? "ortiz") : null,
          reviewedAt: reviewed ? new Date() : null,
        },
      });
    }
    return s;
  }

  // Alex's upcoming sessions (next week), as in the prototype.
  await session({
    learner: "alex", tutor: "maya", subject: "Algebra II", startsAt: at(1, "Tue-3:30"),
    messages: [["alex", "Can we do problems 4–9?"], ["maya", "Yes, bring your notes"]],
  });
  await session({
    learner: "alex", tutor: "priya", subject: "Biology", startsAt: at(1, "Thu-12:10"), space: "Room 112 (Science)",
    messages: [["alex", "Test is Friday 😬"], ["priya", "No stress. Meet me in Room 112 at lunch"]],
  });

  // Ended last week but not marked complete yet: Alex's "How did it go?" prompt.
  await session({
    learner: "alex", tutor: "lena", subject: "Algebra II", startsAt: at(-1, "Fri-12:10"),
    messages: [["lena", "Bring your last quiz and we'll go through it."]],
  });

  // Maya's history: 15 approved sessions (14.5 h). Reviews as in the prototype: 11×5★ and 1×4★ (4.9 from 12
  // ratings), plus a comment-only and a tags-only review that show on the profile but don't count.
  const learnersCycle = ["jordan", "casey", "riley", "samw", "alex"];
  const mayaReviews: { stars?: number | null; tags?: string[]; comment?: string | null }[] = [
    { stars: 5, tags: ["Explained clearly"], comment: "Finally get factoring. She used my actual homework." },
    { stars: 5, tags: ["On time", "Prepared"] },
    { stars: null, comment: "Patient and on time every session." },
    { stars: 4, tags: ["Patient"], comment: "Good, but we ran out of time on the last problem set." },
    { stars: 5 }, { stars: 5, tags: ["Explained clearly"] }, { stars: 5 }, { stars: 5, tags: ["Patient"] },
    { stars: 5, comment: "Walked me through every step of the quiz review." }, { stars: 5 }, { stars: 5, tags: ["Prepared"] }, { stars: 5 },
    { stars: 5, tags: ["On time"] },
    { stars: null, tags: ["Explained clearly", "Patient"] },
  ];
  for (let i = 0; i < 15; i++) {
    const durationMin = i < 2 ? 45 : 60;
    await session({
      learner: learnersCycle[i % learnersCycle.length], tutor: "maya", subject: i % 3 === 0 ? "Precalculus" : "Algebra II",
      startsAt: at(-3 - Math.floor(i / 3), (["Mon-3:30", "Tue-3:30", "Thu-12:10"] as SlotKey[])[i % 3]),
      durationMin, status: "completed", confirmed: true, hours: "approved",
      review: mayaReviews[i],
    });
  }
  // Maya's "Completed sessions" card: one unlogged, two waiting for sign-off.
  await session({ learner: "alex", tutor: "maya", subject: "Algebra II", startsAt: at(-1, "Tue-3:30"), status: "completed", confirmed: true });
  await session({ learner: "jordan", tutor: "maya", subject: "Algebra II", startsAt: at(-1, "Thu-3:30"), durationMin: 60, status: "completed", confirmed: true, hours: "logged" });
  await session({ learner: "casey", tutor: "maya", subject: "Precalculus", startsAt: at(-2, "Mon-3:30"), durationMin: 60, status: "completed", confirmed: false, hours: "logged" });

  // Other tutors' hours waiting for staff (prototype otherHours) plus a little review history.
  await session({ learner: "riley", tutor: "dev", subject: "Calculus", startsAt: at(-1, "Wed-7:00"), durationMin: 60, status: "completed", confirmed: false, hours: "logged" });
  await session({ learner: "samw", tutor: "lena", subject: "Algebra II", startsAt: at(-1, "Fri-12:10"), status: "completed", confirmed: true, hours: "logged" });
  await session({ learner: "alex", tutor: "priya", subject: "Biology", startsAt: at(-1, "Thu-12:10"), status: "completed", confirmed: true, hours: "logged" });
  // Rating spreads from the prototype: Dev 6×5★ 2×4★, Lena 6×5★, Priya 8×5★ 2×4★ (with a comment-only review).
  const schoolHistory: [tutor: string, subject: string, reviews: { stars?: number | null; tags?: string[]; comment?: string | null }[]][] = [
    ["dev", "Calculus", [{ stars: 5, tags: ["Prepared"], comment: "Saved me before my calc quiz." }, { stars: 4 }, { stars: 5 }, { stars: 5, tags: ["On time"] }, { stars: 4 }, { stars: 5 }, { stars: 5 }, { stars: 5 }]],
    ["lena", "Algebra II", [{ stars: 5, tags: ["Explained clearly", "Patient"], comment: "Stoichiometry finally makes sense." }, { stars: 5 }, { stars: 5, tags: ["On time"] }, { stars: 5 }, { stars: 5 }, { stars: 5 }]],
    ["priya", "Biology", [
      { stars: 5, tags: ["Prepared"], comment: "Quizzed me on everything before the bio test." }, { stars: null, comment: "Really helpful with my Spanish essay." },
      { stars: 5 }, { stars: 4 }, { stars: 5 }, { stars: 5, tags: ["On time"] }, { stars: 5 }, { stars: 4 }, { stars: 5 }, { stars: 5 }, { stars: 5 },
    ]],
  ];
  for (const [tutor, subject, reviews] of schoolHistory) {
    for (const [i, review] of reviews.entries()) {
      await session({
        learner: learnersCycle[i % learnersCycle.length], tutor, subject: subject === "Biology" && i === 1 ? "Spanish" : subject,
        startsAt: at(-6 - Math.floor(i / 3), (["Mon-12:10", "Wed-7:00", "Fri-3:30"] as SlotKey[])[i % 3]), status: "completed",
        confirmed: true, hours: "approved", reviewer: tutor === "priya" ? "duarte" : "kim", review,
      });
    }
  }

  // ── Help requests ──
  const in48h = new Date(now.getTime() + 48 * 3600000);
  const spanish = await db.helpRequest.create({
    data: { learnerId: U("alex"), subjectId: subj("Spanish"), description: "Spanish III essay", formats: ["in_person"], expiresAt: in48h, createdAt: new Date(now.getTime() - 2 * 3600000) },
  });
  await db.requestResponse.create({
    data: { requestId: spanish.id, tutorId: U("priya"), message: "I can help with your thesis and past-tense verbs. Wed 3:30 in the library?", createdAt: new Date(now.getTime() - 3600000) },
  });
  await db.helpRequest.create({
    data: { learnerId: U("alex"), subjectId: subj("Chemistry"), description: "Chem lab report", formats: ["in_person"], expiresAt: in48h },
  });
  // Requests in Maya's subjects (her dashboard inbox).
  await db.helpRequest.create({
    data: { learnerId: U("jordan"), subjectId: subj("Algebra II"), description: "Factoring help", formats: ["in_person"], expiresAt: in48h },
  });
  await db.helpRequest.create({
    data: { learnerId: U("casey"), subjectId: subj("Precalculus"), description: "Unit circle", formats: ["in_person"], expiresAt: in48h },
  });

  // ── Report #31-style example: off-platform contact ──
  const jonThread = await db.thread.create({ data: { learnerId: U("riley"), tutorId: U("jon"), subjectId: subj("Spanish") } });
  await db.message.create({ data: { threadId: jonThread.id, senderId: U("jon"), body: "ok see you thursday", createdAt: new Date(now.getTime() - 3 * 3600000) } });
  const flagged = await db.message.create({
    data: { threadId: jonThread.id, senderId: U("jon"), body: "just text me instead, my number is …", flagged: true, createdAt: new Date(now.getTime() - 2 * 3600000) },
  });
  await db.report.create({
    data: {
      reporterId: U("riley"), againstUserId: U("jon"), threadId: jonThread.id, messageId: flagged.id,
      reason: "Off-platform contact", createdAt: new Date(now.getTime() - 3600000),
    },
  });

  // Thread ordering follows the latest message.
  await db.$executeRaw`
    UPDATE "Thread" t SET "lastMessageAt" =
      COALESCE((SELECT MAX(m."createdAt") FROM "Message" m WHERE m."threadId" = t.id), t."createdAt")`;

  // ── Independent sessions for Arun (screen 2j): paid out, released, waiting, and one later today ──
  {
    const arun = users.arun!.id;
    const taylor = users.taylorw!.id;
    const algebraId = subj("Algebra II");
    const HOUR = 3600000;
    const lastFriday = new Date(weekOffset(-1).getTime() + 4 * 86400000);
    const payout = await db.payout.create({
      data: { tutorId: arun, periodStart: weekOffset(-2), periodEnd: lastFriday, amountCents: 3240, status: "paid", paidAt: lastFriday, providerRef: "demo" },
    });
    const paid = async (startsAt: Date, paymentStatus: "captured" | "held", extra: Record<string, unknown> = {}) => {
      const thread = await db.thread.create({ data: { learnerId: taylor, tutorId: arun, subjectId: algebraId, path: "independent" } });
      await db.tutoringSession.create({
        data: {
          threadId: thread.id, learnerId: taylor, tutorId: arun, subjectId: algebraId, path: "independent", format: "online", locationKind: "online",
          startsAt, durationMin: 60, status: startsAt < now ? "completed" : "confirmed", paymentStatus, sessionType: "paid", payMethod: "stripe",
          rateCentsAtBooking: 1800, priceCents: 1800, serviceFeeCents: 150, platformFeeCents: 180, paymentRef: `pi_demo_${thread.id}`,
          meetUrl: fakeMeet(), confirmation: paymentStatus === "captured" ? "happened" : null, confirmedAt: paymentStatus === "captured" ? startsAt : null,
          ...extra,
        },
      });
    };
    await paid(new Date(weekOffset(-1).getTime() + 1 * 86400000 + 23 * HOUR), "captured", { payoutId: payout.id, transferRef: "tr_demo_1" });
    await paid(new Date(weekOffset(-1).getTime() + 3 * 86400000 + 23 * HOUR), "captured", { payoutId: payout.id, transferRef: "tr_demo_2" });
    await paid(new Date(now.getTime() - 3 * 86400000), "captured");
    await paid(new Date(now.getTime() - 26 * HOUR), "held");
    await paid(new Date(now.getTime() + 2 * HOUR), "held");

    // Trust & Safety: one team member, and a paid session on hold after the learner reported a problem.
    await db.user.create({ data: { email: "safety@tierup.test", name: "Sam Safety", roles: ["trust_safety"], emailVerified: new Date(), onboardedAt: new Date() } });
    const disputedAt = new Date(now.getTime() - 2 * 86400000);
    await paid(disputedAt, "held");
    const disputed = await db.tutoringSession.findFirstOrThrow({ where: { tutorId: arun, startsAt: disputedAt } });
    await db.tutoringSession.update({ where: { id: disputed.id }, data: { paymentStatus: "disputed", confirmation: "problem", confirmedAt: disputedAt } });
    // Alex's upcoming paid session with Theo, in person at a library (paid by Alex's parent).
    {
      const theo = users.theo!.id;
      const chemistry = subj("Chemistry");
      const startsAt = slotInstant(weekOffset(1), DAY.Wed, TIME["4:30"]);
      const placeId = await library("Patrick Henry Library");
      const thread = await db.thread.create({ data: { learnerId: U("alex"), tutorId: theo, subjectId: chemistry, path: "independent" } });
      await db.message.create({ data: { threadId: thread.id, senderId: theo, body: "See you at Patrick Henry. I'll grab a table near the front desk.", createdAt: new Date(now.getTime() - 30 * 60000) } });
      await db.tutoringSession.create({
        data: {
          threadId: thread.id, learnerId: U("alex"), tutorId: theo, subjectId: chemistry, path: "independent",
          format: "in_person", locationKind: "public_place", publicPlaceId: placeId, location: "Patrick Henry Library",
          // Paid directly between families: Alex's parent paid TierUp's $1 booking fee and has Theo's family's instructions.
          startsAt, durationMin: 60, status: "confirmed", paymentStatus: "none", sessionType: "paid", payMethod: "direct",
          rateCentsAtBooking: 2200, priceCents: 2200, bookingFeeCents: 100, bookingFeeStatus: "paid", bookingFeeRef: `pi_demo_fee_${thread.id}`,
          directAckAt: new Date(now.getTime() - 3600000), directAckBy: "parent", payToken: token(),
        },
      });
    }
    await db.tutoringSession.update({ where: { id: disputed.id }, data: { confirmationNote: "We only covered 15 minutes, then the tutor left." } });
    await db.report.create({
      data: { automatic: true, reporterId: taylor, againstUserId: arun, sessionId: disputed.id, threadId: disputed.threadId, path: "independent", reason: "Learner reported a problem with a paid session (refund review): We only covered 15 minutes, then the tutor left." },
    });
  }

  // ── Rosa's volunteer sessions (wireframe 2p): two confirmed (in her volunteer log), one waiting for the
  // learner, and one upcoming. Free: no prices, paymentStatus "none".
  {
    const rosa = users.rosa!.id;
    const taylor = users.taylorw!.id;
    const spanish = subj("Spanish");
    const HOUR = 3600000;
    const free = async (startsAt: Date, durationMin: number, confirmed: boolean | null) => {
      const thread = await db.thread.create({ data: { learnerId: taylor, tutorId: rosa, subjectId: spanish, path: "independent" } });
      const past = startsAt < now;
      const session = await db.tutoringSession.create({
        data: {
          threadId: thread.id, learnerId: taylor, tutorId: rosa, subjectId: spanish, path: "independent", format: "online", locationKind: "online",
          startsAt, durationMin, sessionType: "volunteer", paymentStatus: "none", meetUrl: fakeMeet(),
          status: past && confirmed ? "completed" : "confirmed",
          confirmation: confirmed ? "happened" : null, confirmedAt: confirmed ? new Date(startsAt.getTime() + durationMin * 60000) : null,
          learnerConfirmedAt: confirmed ? new Date(startsAt.getTime() + durationMin * 60000) : null,
        },
      });
      if (confirmed) {
        await seedReview(session.id, { stars: 5, comment: durationMin === 60 ? "Rosa made me actually talk in Spanish. So helpful." : null });
        await db.volunteerHourEntry.create({
          data: { tutorId: rosa, sessionId: session.id, minutes: durationMin, source: "learner_confirmed", confirmedAt: new Date(startsAt.getTime() + durationMin * 60000) },
        });
      }
    };
    await free(new Date(now.getTime() - 9 * 86400000), 60, true);
    await free(new Date(now.getTime() - 5 * 86400000), 30, true);
    await free(new Date(now.getTime() - 20 * HOUR), 60, null);
    // Upcoming, on a later evening this week (Taylor's one free session at a time).
    await free(slotInstant(weekOffset(1), DAY.Mon, 19 * 60), 60, null);
  }

  // ── Older independent history with reviews, the prototype's rating spreads: Arun 11×5★ 3×4★, Rosa 8×5★ 1×4★ (with
  // the two above), Theo 7×5★. Months back, so this month's earnings and logs don't change. Arun and Theo: paid
  // directly between families; Rosa: volunteer (in her log).
  {
    const DAYMS = 86400000;
    const history: [tutor: string, subject: string, kind: "direct" | "volunteer", reviews: { stars?: number | null; tags?: string[]; comment?: string | null }[]][] = [
      ["arun", "Calculus", "direct", [
        { stars: 5, tags: ["Explained clearly"], comment: "Explained it better than my textbook. Worth it." }, { stars: 4, tags: ["On time"], comment: "Met at the library, super focused hour." },
        ...Array.from({ length: 10 }, (_, i) => ({ stars: 5, tags: i % 3 === 0 ? ["Prepared"] : [] })), { stars: 4 }, { stars: 4 },
      ]],
      ["rosa", "Spanish", "volunteer", [{ stars: 5, tags: ["Patient"], comment: "We only spoke Spanish the whole hour. So helpful." }, ...Array.from({ length: 5 }, () => ({ stars: 5 })), { stars: 4 }]],
      ["theo", "Chemistry", "direct", [{ stars: 5, tags: ["Explained clearly", "Prepared"] }, ...Array.from({ length: 6 }, () => ({ stars: 5 }))]],
    ];
    for (const [tutorKey, subject, kind, reviews] of history) {
      for (const [i, review] of reviews.entries()) {
        const learnerId = U(i % 2 ? "alex" : "taylorw");
        const startsAt = new Date(now.getTime() - (40 + i * 7) * DAYMS);
        const thread = await db.thread.create({ data: { learnerId, tutorId: U(tutorKey), subjectId: subj(subject), path: "independent" } });
        const done = new Date(startsAt.getTime() + 60 * 60000);
        const s = await db.tutoringSession.create({
          data: {
            threadId: thread.id, learnerId, tutorId: U(tutorKey), subjectId: subj(subject), path: "independent", format: "online", locationKind: "online",
            startsAt, durationMin: 60, status: "completed", meetUrl: fakeMeet(), confirmation: "happened", confirmedAt: done, learnerConfirmedAt: done,
            ...(kind === "volunteer"
              ? { sessionType: "volunteer" as const, paymentStatus: "none" as const }
              : { sessionType: "paid" as const, payMethod: "direct" as const, paymentStatus: "none" as const, rateCentsAtBooking: 2000, priceCents: 2000, directAckAt: startsAt, directAckBy: "parent" }),
          },
        });
        await seedReview(s.id, review);
        if (kind === "volunteer") {
          await db.volunteerHourEntry.create({ data: { tutorId: U(tutorKey), sessionId: s.id, minutes: 60, source: "learner_confirmed", confirmedAt: done } });
        }
      }
    }
  }

  // Background jobs shouldn't send emails about demo history on their first run.
  await db.report.updateMany({ data: { staffNotifiedAt: now } });
  await db.thread.updateMany({ data: { learnerEmailedAt: now, tutorEmailedAt: now } });
  await db.tutoringSession.updateMany({ where: { startsAt: { lt: now } }, data: { reminderSentAt: now, meetEndedAt: now } });

  const counts = {
    schools: await db.school.count(),
    subjects: await db.subject.count(),
    users: await db.user.count(),
    sessions: await db.tutoringSession.count(),
  };
  console.log("Seeded", counts);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
