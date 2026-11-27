import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/email/send", () => ({ sendEmail: async () => {}, sendEmailSafely: async () => {} }));

import { independentOpenStarts, nextOpenStart, saveWindows } from "@/server/services/availability";
import { completeOnboarding } from "@/server/services/onboarding";
import { addPath } from "@/server/services/paths";
import { db, makeAccount, makeLearner, makeSchool, makeSubjects, resetDb } from "./helpers";

beforeEach(async () => {
  process.env.INDEPENDENT_PATH = "on";
  await resetDb();
});
afterEach(() => {
  delete process.env.INDEPENDENT_PATH;
});
afterAll(() => db.$disconnect());

const TUE = 2;
const NOW = new Date("2026-12-01T12:00:00Z"); // Tuesday morning

async function independentUser(email: string, role: "learner" | "tutor", timeZone: string, blocks: ("evening" | "weekend")[] = ["evening"]) {
  const [algebra] = await db.subject.findMany({ where: { name: "Algebra II" } });
  const account = await makeAccount(email);
  await completeOnboarding(account.id, {
    role, path: "independent", firstName: "Indy", lastName: "User", grade: null, birthDate: "2000-01-01", city: "Denver", region: "CO",
    timeZone, subjectKeys: [algebra!.id], blocks, format: "online",
  }, NOW);
  return account;
}

describe("independent availability", () => {
  beforeEach(async () => {
    await makeSubjects("Algebra II");
  });

  it("sign-up turns the picked times into clock-time windows", async () => {
    const u = await independentUser("t@gmail.test", "tutor", "America/Denver", ["evening", "weekend"]);
    const windows = await db.availabilityWindow.findMany({ where: { userId: u.id }, orderBy: [{ weekday: "asc" }] });
    expect(windows).toHaveLength(7);
    expect(windows.find((w) => w.weekday === TUE)).toMatchObject({ startMinute: 1080, endMinute: 1260 });
  });

  it("saves merged windows and the time zone, and rejects bad input", async () => {
    const u = await independentUser("t@gmail.test", "tutor", "America/Denver");
    await saveWindows(u.id, {
      timeZone: "America/Chicago",
      windows: [
        { weekday: TUE, startMinute: 1080, endMinute: 1140 },
        { weekday: TUE, startMinute: 1140, endMinute: 1200 },
      ],
    });
    expect(await db.availabilityWindow.findMany({ where: { userId: u.id }, select: { weekday: true, startMinute: true, endMinute: true } })).toEqual([
      { weekday: TUE, startMinute: 1080, endMinute: 1200 },
    ]);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).timeZone).toBe("America/Chicago");
    await expect(saveWindows(u.id, { timeZone: "Mars/Olympus", windows: [] })).rejects.toThrow("Pick your time zone.");
    await expect(saveWindows(u.id, { timeZone: "America/Chicago", windows: [{ weekday: 1, startMinute: 615, endMinute: 700 }] })).rejects.toThrow("half hour");
  });

  it("is only for the independent path", async () => {
    const school = await makeSchool();
    const learner = await makeLearner({ email: "lea@test-academy.test", schoolId: school.id });
    await db.pathProfile.create({ data: { userId: learner.id, role: "learner", path: "school" } });
    await expect(saveWindows(learner.id, { timeZone: "America/New_York", windows: [] })).rejects.toThrow("independent path");
  });

  it("finds times both are free across time zones, around booked sessions", async () => {
    const tutor = await independentUser("t@gmail.test", "tutor", "America/Denver"); // evenings 6–9 pm MT
    const learner = await independentUser("l@gmail.test", "learner", "America/New_York"); // evenings 6–9 pm ET
    // Overlap: 8–9 pm ET = 6–7 pm MT = 01:00–02:00 UTC.
    const starts = await independentOpenStarts(learner.id, tutor.id, 60, NOW);
    expect(starts[0]!.toISOString()).toBe("2026-12-02T01:00:00.000Z");
    expect(starts.filter((s) => s < new Date("2026-12-02T12:00:00Z"))).toHaveLength(1);

    // The tutor books someone else at that hour.
    const [algebra] = await db.subject.findMany({ where: { name: "Algebra II" } });
    const other = await makeAccount("o@gmail.test");
    const thread = await db.thread.create({ data: { learnerId: other.id, tutorId: tutor.id, subjectId: algebra!.id, path: "independent" } });
    await db.tutoringSession.create({
      data: { threadId: thread.id, learnerId: other.id, tutorId: tutor.id, subjectId: algebra!.id, path: "independent", startsAt: new Date("2026-12-02T01:00:00Z"), durationMin: 60, format: "online" },
    });
    const after = await independentOpenStarts(learner.id, tutor.id, 60, NOW);
    expect(after[0]!.toISOString()).toBe("2026-12-03T01:00:00.000Z");
    expect(await nextOpenStart(tutor.id, NOW)).toEqual(new Date("2026-12-02T02:00:00Z"));
  });

  it("adding the independent path starts from the sign-up times", async () => {
    const school = await makeSchool();
    const learner = await makeLearner({ email: "lea@test-academy.test", schoolId: school.id });
    await db.user.update({ where: { id: learner.id }, data: { availabilityBlocks: ["weekend"] } });
    await db.pathProfile.create({ data: { userId: learner.id, role: "learner", path: "school" } });
    await addPath(learner.id, { path: "independent", birthDate: "2000-01-01", city: "Fairfax", region: "VA", timeZone: "America/New_York" }, NOW);
    const windows = await db.availabilityWindow.findMany({ where: { userId: learner.id } });
    expect(windows.map((w) => w.weekday).sort()).toEqual([0, 6]);
  });
});
