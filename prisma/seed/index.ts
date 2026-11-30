// Seeds the catalog (64 DMV schools, 80 courses) and a demo world that mirrors the prototype:
// Alex P. (learner), tutors Maya/Dev/Lena/Priya at "Lincoln High School (Demo)", Sam at
// "Grant High School (Demo)", and their teachers. Dates are relative to when the seed runs,
// so upcoming sessions always land next week.
// Run: npm run db:seed   (WIPES and recreates all data; local databases only)
// For production use `npm run db:seed:catalog` instead.
import { PrismaClient, type Format, type Role } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { DEFAULT_SLOTS as SLOTS, DEFAULT_SPACES as SPACES, seedCatalog } from "./catalog";
import { slotInstant, weekStart } from "../../src/lib/time";
import { windowsFromBlocks } from "../../src/lib/windows";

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
    avail?: SlotKey[];
    consent?: "approved" | "pending";
  };
  const people: Person[] = [
    // Staff (teachers)
    { key: "ortiz", name: "Ms. Ortiz", school: lincoln, roles: ["staff"] },
    { key: "kim", name: "Mr. Kim", school: lincoln, roles: ["staff"] },
    { key: "abara", name: "Ms. Abara", school: lincoln, roles: ["staff"] },
    { key: "duarte", name: "Ms. Duarte", school: lincoln, roles: ["staff"] },
    { key: "hale", name: "Mr. Hale", school: grant, roles: ["staff"] },
    // Tutors (from the prototype's TUTORS)
    {
      key: "maya", name: "Maya R.", school: lincoln, roles: ["tutor"], grade: 12, formats: ["in_person", "online"], consent: "approved",
      bio: "I struggled with Algebra in 9th grade and figured out how to make it click. I like working through your actual homework instead of reteaching the whole chapter.",
      avail: ["Mon-3:30", "Tue-12:10", "Tue-3:30", "Wed-4:30", "Wed-7:00", "Thu-12:10", "Thu-7:00", "Fri-3:30"],
    },
    {
      key: "dev", name: "Dev P.", school: lincoln, roles: ["tutor"], grade: 11, formats: ["online"], consent: "approved",
      bio: "Calc nerd. I'm best for quick online sessions the night before a quiz.",
      avail: ["Mon-7:00", "Wed-7:00", "Thu-7:00", "Wed-12:10"],
    },
    {
      key: "sam", name: "Sam K.", school: grant, roles: ["tutor"], grade: 12, formats: ["online"], consent: "approved",
      bio: "Future pre-med. I draw a lot of diagrams, so bring paper.",
      avail: ["Tue-4:30", "Thu-4:30", "Fri-4:30"],
    },
    {
      key: "lena", name: "Lena T.", school: lincoln, roles: ["tutor"], grade: 11, formats: ["in_person", "online"], consent: "approved",
      bio: "Lab reports and stoichiometry are my thing.",
      avail: ["Mon-12:10", "Fri-3:30", "Fri-12:10"],
    },
    {
      key: "priya", name: "Priya S.", school: lincoln, roles: ["tutor"], grade: 12, formats: ["in_person", "online"], consent: "approved",
      bio: "AP Bio 5 and fluent in Spanish. Happy to quiz you before tests.",
      avail: ["Tue-12:10", "Thu-12:10", "Wed-3:30", "Mon-4:30"],
    },
    {
      key: "jon", name: "Jon M.", school: lincoln, roles: ["tutor"], grade: 11, formats: ["online"], consent: "pending",
      avail: ["Tue-3:30", "Thu-3:30"],
    },
    // Learners
    {
      key: "alex", name: "Alex P.", school: lincoln, roles: ["learner"], grade: 10, formats: ["in_person", "online"], consent: "approved",
      avail: ["Mon-3:30", "Tue-12:10", "Tue-3:30", "Wed-7:00", "Thu-12:10", "Thu-4:30", "Thu-7:00", "Fri-3:30", "Fri-4:30", "Mon-7:00", "Wed-3:30"],
    },
    { key: "jordan", name: "Jordan L.", school: lincoln, roles: ["learner"], grade: 9, formats: ["online"], consent: "approved", avail: ["Wed-12:10"] },
    { key: "casey", name: "Casey M.", school: lincoln, roles: ["learner"], grade: 11, formats: ["online"], consent: "approved", avail: ["Thu-7:00"] },
    { key: "riley", name: "Riley S.", school: lincoln, roles: ["learner"], grade: 10, formats: ["in_person"], consent: "approved", avail: ["Fri-3:30"] },
    { key: "samw", name: "Sam W.", school: lincoln, roles: ["learner"], grade: 10, formats: ["online"], consent: "approved", avail: ["Fri-12:10"] },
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
    ["sam", "Biology", "hale", "approved", "A"],
    ["sam", "Chemistry", "hale", "approved", "A−"],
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

  // ── Independent path (screen 2g): no school, no teacher approval, paid on Google Meet ──
  const yearsAgo = (y: number) => new Date(Date.UTC(new Date().getUTCFullYear() - y, 2, 14));
  const independents: {
    key: string; name: string; role: "learner" | "tutor"; grade: number | null; born: Date; city: string; region: string; timeZone: string;
    bio?: string; rateCents?: number; subjects: [string, number?][];
  }[] = [
    {
      key: "arun", name: "Arun K.", role: "tutor", grade: null, born: yearsAgo(19), city: "Austin", region: "TX", timeZone: "America/Chicago",
      bio: "College freshman studying engineering. I explain the why, then we do your homework together.", rateCents: 1800,
      subjects: [["Algebra II"], ["Precalculus"]],
    },
    {
      key: "rosa", name: "Rosa L.", role: "tutor", grade: 12, born: yearsAgo(17), city: "Miami", region: "FL", timeZone: "America/New_York",
      bio: "Algebra was my worst subject until it wasn't. Patient and step by step.", rateCents: 1500,
      subjects: [["Algebra II"], ["Geometry", 2000]],
    },
    { key: "taylorw", name: "Taylor W.", role: "learner", grade: 11, born: yearsAgo(16), city: "Portland", region: "OR", timeZone: "America/Los_Angeles", subjects: [["Algebra II"]] },
  ];
  for (const p of independents) {
    const slug = p.name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "");
    const minor = p.born > yearsAgo(18);
    const user = await db.user.create({
      data: {
        name: p.name, email: `${slug}@independent.test`, emailVerified: new Date(), roles: [p.role], grade: p.grade, bio: p.bio,
        birthDate: p.born, city: p.city, region: p.region, timeZone: p.timeZone, formats: ["online"],
        availabilityBlocks: ["evening", "weekend"], onboardedAt: new Date(),
        windows: { create: windowsFromBlocks(["evening", "weekend"]) },
        paths: { create: { role: p.role, path: "independent" } },
        consent: minor
          ? { create: { parentEmail: `parent.${slug}@example.com`, token: token(), status: "approved", decidedAt: new Date() } }
          : undefined,
        tutorStatus: p.role === "tutor" ? { create: {} } : undefined,
        // Seeded as fully set up (ID check, payout and Google done) so they're bookable once checkout lands.
        independentTutor:
          p.role === "tutor"
            ? {
                create: {
                  baseRateCents: p.rateCents, idVerificationStatus: "verified", idVerificationRef: `vs_demo_${slug}`,
                  payoutProvider: "stripe_bank", payoutAccountRef: `acct_demo_${slug}`, payoutsEnabled: true, payoutLast4: "4821",
                  payoutHolder: minor ? "parent" : "tutor", googleConnected: true, googleAccountEmail: `${slug}@gmail.test`,
                },
              }
            : undefined,
      },
    });
    users[p.key] = user;
    for (const [name, rateCents] of p.subjects) {
      if (p.role === "tutor") await db.independentTutorSubject.create({ data: { tutorId: user.id, subjectId: subj(name), rateCents } });
      else await db.learnerSubject.create({ data: { userId: user.id, subjectId: subj(name) } });
    }
  }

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
    format: Format;
    status?: "confirmed" | "completed";
    confirmed?: boolean;
    messages?: [from: string, body: string][];
    review?: { stars: number; tags: string[]; comment?: string };
    hours?: "logged" | "approved" | "rejected";
    reviewer?: string;
  }) {
    const durationMin = opts.durationMin ?? 45;
    const online = opts.format === "online";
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
        format: opts.format,
        location: online ? null : "Library",
        meetUrl: online ? fakeMeet() : null,
        status: opts.status ?? "confirmed",
        learnerConfirmedAt: opts.confirmed ? new Date(opts.startsAt.getTime() + durationMin * 60000) : null,
      },
    });
    if (opts.review) {
      await db.review.create({ data: { sessionId: s.id, learnerId: U(opts.learner), ...opts.review } });
    }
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
    learner: "alex", tutor: "maya", subject: "Algebra II", startsAt: at(1, "Tue-3:30"), format: "in_person",
    messages: [["alex", "Can we do problems 4–9?"], ["maya", "Yes, bring your notes"]],
  });
  await session({
    learner: "alex", tutor: "priya", subject: "Biology", startsAt: at(1, "Thu-12:10"), format: "online",
    messages: [["alex", "Test is Friday 😬"], ["priya", "No stress. I'll send the Meet link reminder at lunch"]],
  });

  // Ended last week but not marked complete yet: Alex's "How did it go?" prompt.
  await session({
    learner: "alex", tutor: "lena", subject: "Algebra II", startsAt: at(-1, "Fri-12:10"), format: "online",
    messages: [["lena", "Bring your last quiz and we'll go through it."]],
  });

  // Maya's history: 15 approved sessions (14.5 h) with 12 reviews averaging 4.9.
  const learnersCycle = ["jordan", "casey", "riley", "samw", "alex"];
  const reviewTexts = [
    "Finally get factoring. She used my actual homework.",
    "Patient and on time every session.",
  ];
  for (let i = 0; i < 15; i++) {
    const durationMin = i < 2 ? 45 : 60;
    await session({
      learner: learnersCycle[i % learnersCycle.length], tutor: "maya", subject: i % 3 === 0 ? "Precalculus" : "Algebra II",
      startsAt: at(-3 - Math.floor(i / 3), (["Mon-3:30", "Tue-3:30", "Thu-12:10"] as SlotKey[])[i % 3]),
      durationMin, format: i % 2 ? "online" : "in_person", status: "completed", confirmed: true, hours: "approved",
      review: i < 12 ? { stars: i === 5 ? 4 : 5, tags: ["Explained clearly", "Patient"], comment: reviewTexts[i] } : undefined,
    });
  }
  // Maya's "Completed sessions" card: one unlogged, two waiting for sign-off.
  await session({ learner: "alex", tutor: "maya", subject: "Algebra II", startsAt: at(-1, "Tue-3:30"), format: "in_person", status: "completed", confirmed: true });
  await session({ learner: "jordan", tutor: "maya", subject: "Algebra II", startsAt: at(-1, "Thu-3:30"), durationMin: 60, format: "online", status: "completed", confirmed: true, hours: "logged" });
  await session({ learner: "casey", tutor: "maya", subject: "Precalculus", startsAt: at(-2, "Mon-3:30"), durationMin: 60, format: "online", status: "completed", confirmed: false, hours: "logged" });

  // Other tutors' hours waiting for staff (prototype otherHours) plus a little review history.
  await session({ learner: "riley", tutor: "dev", subject: "Calculus", startsAt: at(-1, "Wed-7:00"), durationMin: 60, format: "online", status: "completed", confirmed: false, hours: "logged" });
  await session({ learner: "samw", tutor: "lena", subject: "Algebra II", startsAt: at(-1, "Fri-12:10"), format: "online", status: "completed", confirmed: true, hours: "logged" });
  await session({ learner: "alex", tutor: "priya", subject: "Biology", startsAt: at(-1, "Thu-12:10"), format: "online", status: "completed", confirmed: true, hours: "logged" });
  for (const [tutor, subject, stars] of [
    ["dev", "Calculus", 5], ["dev", "Calculus", 4], ["dev", "Algebra II", 5],
    ["lena", "Algebra II", 5], ["lena", "Algebra II", 5],
    ["priya", "Biology", 5], ["priya", "Spanish", 4], ["priya", "Biology", 5],
  ] as const) {
    await session({
      learner: "jordan", tutor, subject, startsAt: at(-6, "Wed-7:00"), format: "online", status: "completed",
      confirmed: true, hours: "approved", reviewer: tutor === "priya" ? "duarte" : "kim", review: { stars, tags: ["On time"] },
    });
  }

  // ── Help requests ──
  const in48h = new Date(now.getTime() + 48 * 3600000);
  const spanish = await db.helpRequest.create({
    data: { learnerId: U("alex"), subjectId: subj("Spanish"), description: "Spanish III essay", formats: ["in_person", "online"], expiresAt: in48h, createdAt: new Date(now.getTime() - 2 * 3600000) },
  });
  await db.requestResponse.create({
    data: { requestId: spanish.id, tutorId: U("priya"), message: "I can help with your thesis and past-tense verbs. Wed 3:30 in the library or online?", createdAt: new Date(now.getTime() - 3600000) },
  });
  await db.helpRequest.create({
    data: { learnerId: U("alex"), subjectId: subj("Chemistry"), description: "Chem lab report", formats: ["in_person", "online"], expiresAt: in48h },
  });
  // Requests in Maya's subjects (her dashboard inbox).
  await db.helpRequest.create({
    data: { learnerId: U("jordan"), subjectId: subj("Algebra II"), description: "Factoring help", formats: ["online"], expiresAt: in48h },
  });
  await db.helpRequest.create({
    data: { learnerId: U("casey"), subjectId: subj("Precalculus"), description: "Unit circle", formats: ["online"], expiresAt: in48h },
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
          threadId: thread.id, learnerId: taylor, tutorId: arun, subjectId: algebraId, path: "independent", format: "online",
          startsAt, durationMin: 60, status: startsAt < now ? "completed" : "confirmed", paymentStatus,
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
    await db.review.create({ data: { sessionId: disputed.id, learnerId: taylor, happened: "cut_short", stars: 2, comment: "We only covered 15 minutes, then the tutor left." } });
    await db.report.create({
      data: { automatic: true, reporterId: taylor, againstUserId: arun, sessionId: disputed.id, threadId: disputed.threadId, path: "independent", reason: "Learner reported a problem with a paid session (refund review): We only covered 15 minutes, then the tutor left." },
    });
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
