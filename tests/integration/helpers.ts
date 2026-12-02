import { PrismaClient, type TimeBlock } from "@prisma/client";

export const db = new PrismaClient();

/** Empties every table except migrations. */
export async function resetDb() {
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
}

const SLOTS: { label: string; startMinute: number; block: TimeBlock }[] = [
  { label: "Lunch", startMinute: 730, block: "lunch" },
  { label: "3:30 pm", startMinute: 930, block: "after_school" },
  { label: "4:30 pm", startMinute: 990, block: "after_school" },
  { label: "7:00 pm", startMinute: 1140, block: "evening" },
];

export async function makeSchool(name = "Test Academy", domains: string[] = ["test-academy.test"]) {
  return db.school.create({
    data: {
      name,
      state: "DC",
      staffEmailDomains: domains,
      approvedSpaces: ["Library"],
      slots: { create: SLOTS.map((s, i) => ({ ...s, sortOrder: i })) },
    },
  });
}

export async function makeSubjects(...names: string[]) {
  return Promise.all(names.map((name, i) => db.subject.create({ data: { name, group: "Math", sortOrder: i } })));
}

/**
 * Links a Gmail Google login to the account, as "Continue with Google" would. The independent path needs one
 * (PLAN.md §5b). Safe to call twice.
 */
export async function linkGmail(userId: string, gmail = `${userId}@gmail.com`) {
  await db.account.upsert({
    where: { provider_providerAccountId: { provider: "google", providerAccountId: `g-${userId}` } },
    create: { userId, type: "oidc", provider: "google", providerAccountId: `g-${userId}`, email: gmail },
    update: { email: gmail },
  });
}

/** A freshly signed-in account that hasn't onboarded yet. */
export async function makeAccount(email: string) {
  return db.user.create({ data: { email } });
}

type Person = {
  email: string;
  name?: string;
  schoolId: string | null;
  formats?: ("in_person" | "online")[];
  consent?: "approved" | "pending";
  /** [weekday, startMinute] pairs; must match the school's slots. */
  avail?: [number, number][];
};

async function addAvailability(userId: string, schoolId: string | null, avail: [number, number][] = []) {
  if (!schoolId || avail.length === 0) return;
  const slots = await db.schoolSlot.findMany({ where: { schoolId } });
  await db.availabilitySlot.createMany({
    data: avail.map(([weekday, minute]) => ({ userId, weekday, slotId: slots.find((s) => s.startMinute === minute)!.id })),
  });
}

/** An onboarded learner. */
export async function makeLearner(p: Person) {
  const u = await db.user.create({
    data: {
      email: p.email,
      name: p.name ?? "Lea Learner",
      roles: ["learner"],
      schoolId: p.schoolId,
      grade: 10,
      formats: p.formats ?? ["in_person", "online"],
      onboardedAt: new Date(),
      consent: { create: { parentEmail: `parent+${p.email}`, token: `t-${p.email}`, status: p.consent ?? "approved" } },
    },
  });
  await addAvailability(u.id, p.schoolId, p.avail);
  return u;
}

/** An onboarded tutor with per-subject approval statuses. */
/** A complete tutor profile for one path, as `tutorProfiles.create` data (SPEC §3: listed tutors need one). */
export function profileCreate(path: "school" | "independent", name = "Tia Tutor") {
  const [first, last] = name.split(" ");
  return {
    path,
    displayName: last ? `${first} ${last[0]}.` : first!,
    headline: "Algebra that finally clicks",
    bio: "I got an A in this class last year and I like explaining it step by step.",
    teachingStyles: ["step_by_step" as const],
    locationText: path === "independent" ? "Austin, TX" : null,
    completeness: 100,
  };
}

/** An onboarded school tutor, with a complete school profile unless `profile: false`. */
export async function makeTutor(p: Person & { subjects: Record<string, "approved" | "pending" | "revoked">; paused?: boolean; profile?: boolean }) {
  const u = await db.user.create({
    data: {
      email: p.email,
      name: p.name ?? "Tia Tutor",
      roles: ["tutor"],
      schoolId: p.schoolId,
      grade: 12,
      formats: p.formats ?? ["in_person", "online"],
      onboardedAt: new Date(),
      consent: { create: { parentEmail: `parent+${p.email}`, token: `t-${p.email}`, status: p.consent ?? "approved" } },
      tutorStatus: { create: { paused: p.paused ?? false } },
      tutorSubjects: { create: Object.entries(p.subjects).map(([subjectId, status]) => ({ subjectId, status })) },
      ...(p.profile === false ? {} : { tutorProfiles: { create: profileCreate("school", p.name ?? "Tia Tutor") } }),
    },
  });
  await addAvailability(u.id, p.schoolId, p.avail);
  return u;
}

// ─── Sign-up ────────────────────────────────────────────────────────────────

import { completeOnboarding } from "@/server/services/onboarding";
import type { OnboardingInput } from "@/lib/validation/onboarding";

/** A profile that passes every check (SPEC §3). */
export const TEST_PROFILE = {
  displayName: "Tia T.",
  headline: "Algebra that finally clicks",
  bio: "I got an A in this class last year and I like explaining it step by step.",
  teachingStyles: ["step_by_step" as const],
};

/**
 * completeOnboarding with what v2 requires of tutors filled in, unless the test sets it: a valid profile,
 * a school space (school path), and on the independent path a linked Gmail login, how they meet (online) and a $20 rate. Tests about those rules call
 * completeOnboarding directly.
 */
export async function signUp(userId: string, input: OnboardingInput, now?: Date) {
  const independent = input.path === "independent";
  const tutor = input.role === "tutor";
  // The independent path signs in with a Gmail Google login (PLAN.md §5b).
  if (independent) await linkGmail(userId);
  return completeOnboarding(
    userId,
    {
      ...input,
      // Tests that don't say which offerings they want get the pre-2026-12-02 default: tutoring for pay through
      // TierUp (Stripe), at $20/hr unless they pass a rate.
      ...(independent && tutor && input.paidOn === undefined && input.volunteerOn === undefined
        ? { volunteerOn: false, paidOn: true, payDirectOn: false, payStripeOn: true }
        : {}),
      ...(tutor && !input.profile ? { profile: { ...TEST_PROFILE, ...(independent ? { locationText: "Austin, TX" } : {}) } } : {}),
      // Every test school has a "Library" space.
      ...(tutor && !independent && !input.schoolSpaces?.length ? { schoolSpaces: ["Library"] } : {}),
      ...(independent && !input.meet ? { meet: "online" as const } : {}),
      ...(independent && tutor && input.rateCents === undefined ? { rateCents: 2000 } : {}),
    },
    now,
  );
}
