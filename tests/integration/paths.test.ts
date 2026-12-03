import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email/send";

const sent: Email[] = [];
vi.mock("@/server/email/send", () => ({
  sendEmail: async (e: Email) => void sent.push(e),
  sendEmailSafely: async (e: Email) => void sent.push(e),
}));

import { addPath } from "@/server/services/paths";
import { threadRole } from "@/server/services/messaging";
import { tutorHours } from "@/server/services/hours";
import * as m from "@/server/services/moderation";
import type { OnboardingInput } from "@/lib/validation/onboarding";
import { db, makeAccount, makeLearner, makeSchool, makeSubjects, makeTutor, resetDb, signUp, linkGmail } from "./helpers";

const NOW = new Date("2026-11-27T12:00:00Z");

beforeEach(async () => {
  sent.length = 0;
  process.env.INDEPENDENT_PATH = "on";
  await resetDb();
});
afterEach(() => {
  delete process.env.INDEPENDENT_PATH;
});
afterAll(() => db.$disconnect());

function independent(overrides: Partial<OnboardingInput>): OnboardingInput {
  return {
    role: "tutor",
    path: "independent",
    firstName: "Arun",
    lastName: "Kumar",
    grade: null,
    birthDate: "2007-03-14",
    city: "Austin",
    region: "TX",
    timeZone: "America/Chicago",
    subjectKeys: [],
    blocks: ["evening"],
    format: "online",
    ...overrides,
  };
}

describe("onboarding on the two paths", () => {
  it("the school path records a school PathProfile", async () => {
    const school = await makeSchool();
    const [algebra] = await makeSubjects("Algebra II");
    const account = await makeAccount("lea@gmail.test");
    await signUp(account.id, {
      role: "learner", firstName: "Lea", lastName: "L", school: { kind: "listed", schoolId: school.id }, grade: 10,
      subjectKeys: [algebra!.id], blocks: ["lunch"], format: "both", parentEmail: "parent@example.com",
    }, NOW);
    expect(await db.pathProfile.findMany({ where: { userId: account.id }, select: { role: true, path: true } })).toEqual([{ role: "learner", path: "school" }]);
  });

  it("an independent tutor gets active subjects with no school, no teacher approval rows and no teacher emails", async () => {
    const [algebra, sat] = await makeSubjects("Algebra II", "SAT Math");
    const account = await makeAccount("arun@gmail.test");
    const result = await signUp(account.id, independent({ subjectKeys: [algebra!.id, sat!.id] }), NOW);
    expect(result.redirectTo).toBe("/dashboard/setup");

    const user = await db.user.findUniqueOrThrow({
      where: { id: account.id },
      include: { paths: true, independentTutor: true, independentSubjects: true, tutorSubjects: true, tutorStatus: true, consent: true },
    });
    expect(user.paths.map((p) => [p.role, p.path])).toEqual([["tutor", "independent"]]);
    expect(user.schoolId).toBeNull();
    expect(user.formats).toEqual(["online"]);
    expect(user).toMatchObject({ city: "Austin", region: "TX", timeZone: "America/Chicago", grade: null });
    // The rate is set on the "Rate & payout" step at sign-up; the ID check and payout account come after.
    expect(user.independentTutor).toMatchObject({ baseRateCents: 2000, idVerificationStatus: "pending", payoutsEnabled: false, lobbyEnabled: true });
    expect(user.independentSubjects.map((s) => s.subjectId).sort()).toEqual([algebra!.id, sat!.id].sort());
    expect(user.tutorSubjects).toEqual([]);
    expect(user.tutorStatus).not.toBeNull();
    expect(user.consent).toBeNull(); // 19, so no parent consent
    expect(sent).toEqual([]);
  });

  it("an independent minor always needs parent consent, even with PARENT_CONSENT off", async () => {
    const prev = process.env.PARENT_CONSENT;
    process.env.PARENT_CONSENT = "false";
    try {
      const [algebra] = await makeSubjects("Algebra II");
      const account = await makeAccount("rosa@gmail.test");
      await expect(signUp(account.id, independent({ birthDate: "2009-05-01", subjectKeys: [algebra!.id] }), NOW)).rejects.toThrow(
        "Enter your parent's email.",
      );
      await signUp(account.id, independent({ birthDate: "2009-05-01", subjectKeys: [algebra!.id], parentEmail: "mom@example.com" }), NOW);
      const consent = await db.parentConsent.findUniqueOrThrow({ where: { studentId: account.id } });
      expect(consent.status).toBe("pending");
      expect(sent).toHaveLength(1);
      expect(sent[0]!.to).toBe("mom@example.com");
      expect(sent[0]!.text).toContain("as an independent tutor");
    } finally {
      process.env.PARENT_CONSENT = prev;
    }
  });

  it("rejects independent tutors under 16, and the independent path while the flag is off", async () => {
    const [algebra] = await makeSubjects("Algebra II");
    const account = await makeAccount("kid@gmail.test");
    await expect(
      signUp(account.id, independent({ birthDate: "2011-01-01", subjectKeys: [algebra!.id], parentEmail: "p@example.com" }), NOW),
    ).rejects.toThrow("at least 16");
    delete process.env.INDEPENDENT_PATH;
    await expect(signUp(account.id, independent({ subjectKeys: [algebra!.id] }), NOW)).rejects.toThrow("isn't open yet");
  });

  it("an independent learner needs no school and gets no class-teacher digests", async () => {
    const [algebra] = await makeSubjects("Algebra II");
    const account = await makeAccount("taylor@gmail.test");
    const result = await signUp(
      account.id,
      independent({ role: "learner", birthDate: "2000-01-01", subjectKeys: [algebra!.id], classes: { [algebra!.id]: { teacherEmail: "t@school.test" } } }),
      NOW,
    );
    expect(result.redirectTo).toBe("/home");
    const subjects = await db.learnerSubject.findMany({ where: { userId: account.id } });
    expect(subjects).toHaveLength(1);
    expect(subjects[0]!.teacherEmail).toBeNull();
  });
});

describe("Settings › Your paths", () => {
  it("a school tutor adds the independent path, starting from the subjects they teach", async () => {
    const school = await makeSchool();
    const [algebra, bio] = await makeSubjects("Algebra II", "Biology");
    const tutor = await makeTutor({ email: "maya@test-academy.test", schoolId: school.id, subjects: { [algebra!.id]: "approved", [bio!.id]: "revoked" } });
    await db.pathProfile.create({ data: { userId: tutor.id, role: "tutor", path: "school" } });

    // A school-email account adds the independent path by linking a Gmail Google login first (PLAN.md §5b).
    await expect(addPath(tutor.id, { path: "independent", birthDate: "2009-06-01", city: "Fairfax", region: "VA" }, NOW)).rejects.toThrow(
      "Google sign-in with a Gmail address",
    );
    await linkGmail(tutor.id, "maya.r@gmail.com");
    await expect(addPath(tutor.id, { path: "independent" }, NOW)).rejects.toThrow("date of birth");
    // 17, but the parent already approved consent on the school path.
    await addPath(tutor.id, { path: "independent", birthDate: "2009-06-01", city: "Fairfax", region: "VA" }, NOW);

    const user = await db.user.findUniqueOrThrow({ where: { id: tutor.id }, include: { paths: true, independentTutor: true, independentSubjects: true } });
    expect(user.paths.map((p) => p.path).sort()).toEqual(["independent", "school"]);
    expect(user.independentTutor).not.toBeNull();
    expect(user.independentSubjects.map((s) => s.subjectId)).toEqual([algebra!.id]);
    expect(user.schoolId).toBe(school.id);
    await expect(addPath(tutor.id, { path: "independent" }, NOW)).rejects.toThrow("already have this path");
  });

  it("an independent learner adds the school path by picking a school", async () => {
    const school = await makeSchool();
    const [algebra] = await makeSubjects("Algebra II");
    const account = await makeAccount("taylor@gmail.test");
    await signUp(account.id, independent({ role: "learner", birthDate: "2000-01-01", subjectKeys: [algebra!.id] }), NOW);
    await expect(addPath(account.id, { path: "school", schoolId: school.id })).rejects.toThrow("Pick your grade.");
    await addPath(account.id, { path: "school", schoolId: school.id, grade: 11 });
    const user = await db.user.findUniqueOrThrow({ where: { id: account.id }, include: { paths: true } });
    expect(user).toMatchObject({ schoolId: school.id, grade: 11 });
    expect(user.paths.map((p) => p.path).sort()).toEqual(["independent", "school"]);
  });
});

describe("school staff never see independent data", () => {
  it("excludes independent threads, sessions, reports and hours", async () => {
    const school = await makeSchool("Home High", ["home.test"]);
    const [algebra] = await makeSubjects("Algebra II");
    const staff = await db.user.create({ data: { email: "ms.s@home.test", name: "Ms. Staff", roles: ["staff"], schoolId: school.id, onboardedAt: new Date() } });
    // Both students are at the staff member's school, but this session is on the independent path.
    const learner = await makeLearner({ email: "lea@home.test", schoolId: school.id });
    const tutor = await makeTutor({ email: "tom@home.test", schoolId: school.id, subjects: { [algebra!.id]: "approved" } });

    const thread = await db.thread.create({ data: { learnerId: learner.id, tutorId: tutor.id, subjectId: algebra!.id, path: "independent" } });
    const session = await db.tutoringSession.create({
      data: {
        threadId: thread.id, learnerId: learner.id, tutorId: tutor.id, subjectId: algebra!.id, path: "independent",
        startsAt: new Date(Date.now() - 86400000), format: "online", status: "completed", learnerConfirmedAt: new Date(),
        rateCentsAtBooking: 2500, priceCents: 2500, serviceFeeCents: 150, platformFeeCents: 250, paymentStatus: "held",
      },
    });
    await db.hourLog.create({ data: { sessionId: session.id, tutorId: tutor.id, hours: 1 } });
    await db.report.create({ data: { reporterId: learner.id, againstUserId: tutor.id, sessionId: session.id, threadId: thread.id, reason: "Other", path: "independent" } });

    const withUsers = await db.thread.findUniqueOrThrow({ where: { id: thread.id }, include: { learner: true, tutor: true } });
    expect(threadRole(staff, withUsers)).toBeNull();
    expect(threadRole(learner, withUsers)).toBe("learner");
    expect(await m.sessionLog(staff)).toEqual([]);
    expect(await m.reportsQueue(staff)).toEqual([]);
    expect((await m.hoursQueue(staff)).rows).toEqual([]);
    // Independent sessions never count toward service hours.
    const hours = await tutorHours(tutor.id);
    expect(hours.rows).toEqual([]);
    expect(hours.pending).toBe(0);
  });
});
