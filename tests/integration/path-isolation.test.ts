// SPEC §1 and §8 rule 9: data never crosses paths. Every list function returns only the path it's
// asked for; school staff never see independent data, and Trust & Safety never sees school data.
//
// The fixture is the riskiest real case: Maya is a tutor *at a school* who also tutors for pay, and
// Alex is a learner at the same school who also books paid tutors. Each has activity on both paths.
import { beforeEach, describe, expect, it } from "vitest";
import type { Path } from "@prisma/client";
import { listThreads, unreadCount, unreadCounts } from "@/server/services/messaging";
import { hoursQueue, reportsQueue, sessionLog } from "@/server/services/moderation";
import { myOpenRequests, tutorInbox } from "@/server/services/requests";
import { awaitingReview, awaitingTutorWrapUp, tutorWeekCount, upcomingForLearner, upcomingForTutor } from "@/server/services/sessions";
import { safetyReports, safetySessionLog } from "@/server/services/trust-safety";
import { tutorHours } from "@/server/services/hours";
import { db, makeLearner, makeSchool, makeSubjects, makeTutor, resetDb } from "./helpers";

const HOUR = 3600000;

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  await resetDb();
  w = await world();
});

async function world() {
  const school = await makeSchool();
  const [algebra] = await makeSubjects("Algebra II");
  const maya = await makeTutor({ email: "maya@test-academy.test", schoolId: school.id, subjects: { [algebra!.id]: "approved" } });
  const alex = await makeLearner({ email: "alex@test-academy.test", schoolId: school.id });
  const staff = await db.user.create({ data: { email: "ortiz@test-academy.test", roles: ["staff"], schoolId: school.id, onboardedAt: new Date() } });
  const safety = await db.user.create({ data: { email: "safety@tierup.test", roles: ["trust_safety"], onboardedAt: new Date() } });
  await db.pathProfile.createMany({
    data: [
      { userId: maya.id, role: "tutor", path: "school" },
      { userId: maya.id, role: "tutor", path: "independent" },
      { userId: alex.id, role: "learner", path: "school" },
      { userId: alex.id, role: "learner", path: "independent" },
    ],
  });

  const now = Date.now();
  const ids: Record<Path, { upcoming: string; past: string; thread: string }> = {} as never;
  for (const path of ["school", "independent"] as const) {
    const mk = async (startsAt: Date) => {
      const thread = await db.thread.create({ data: { learnerId: alex.id, tutorId: maya.id, subjectId: algebra!.id, path } });
      const session = await db.tutoringSession.create({
        data: {
          threadId: thread.id, learnerId: alex.id, tutorId: maya.id, subjectId: algebra!.id, path, startsAt, status: "confirmed",
          format: path === "school" ? "in_person" : "online", locationKind: path === "school" ? "school_space" : "online",
          location: path === "school" ? "Library" : null,
        },
      });
      return { thread, session };
    };
    const upcoming = await mk(new Date(now + 2 * HOUR));
    const past = await mk(new Date(now - 26 * HOUR));
    // An unread message for each side on each path.
    await db.message.create({ data: { threadId: upcoming.thread.id, senderId: maya.id, body: `hi from ${path}` } });
    await db.message.create({ data: { threadId: past.thread.id, senderId: alex.id, body: `thanks (${path})` } });
    // Hours logged and a report on each path.
    await db.hourLog.create({ data: { sessionId: past.session.id, tutorId: maya.id, hours: 0.75 } });
    await db.report.create({ data: { reporterId: alex.id, againstUserId: maya.id, sessionId: past.session.id, threadId: past.thread.id, path, reason: `report (${path})` } });
    // An open request on each path.
    await db.helpRequest.create({ data: { learnerId: alex.id, subjectId: algebra!.id, description: `help (${path})`, path, expiresAt: new Date(now + 48 * HOUR) } });
    ids[path] = { upcoming: upcoming.session.id, past: past.session.id, thread: upcoming.thread.id };
  }
  const otherLearner = await makeLearner({ email: "jordan@test-academy.test", schoolId: school.id });
  for (const path of ["school", "independent"] as const) {
    await db.helpRequest.create({ data: { learnerId: otherLearner.id, subjectId: algebra!.id, description: `inbox (${path})`, path, expiresAt: new Date(now + 48 * HOUR) } });
  }
  return { school, maya, alex, staff, safety, ids };
}

describe("student lists follow the path they're asked for", () => {
  it.each(["school", "independent"] as const)("threads on the %s path", async (path) => {
    for (const viewer of [w.alex, w.maya]) {
      const threads = await listThreads(viewer, path);
      expect(threads).toHaveLength(2);
      const rows = await db.thread.findMany({ where: { id: { in: threads.map((t) => t.id) } } });
      expect(rows.every((t) => t.path === path)).toBe(true);
    }
  });

  it("counts unread chats per path", async () => {
    expect(await unreadCounts(w.alex.id)).toEqual({ school: 1, independent: 1 });
    expect(await unreadCount(w.maya.id, "school")).toBe(1);
    expect(await unreadCount(w.maya.id, "independent")).toBe(1);
    expect(await unreadCount(w.maya.id)).toBe(2);
  });

  it.each(["school", "independent"] as const)("learner sessions and requests on the %s path", async (path) => {
    expect((await upcomingForLearner(w.alex.id, path)).map((s) => s.id)).toEqual([w.ids[path].upcoming]);
    expect((await awaitingReview(w.alex.id, path)).map((s) => s.id)).toEqual([w.ids[path].past]);
    expect((await myOpenRequests(w.alex.id, path)).map((r) => r.description)).toEqual([`help (${path})`]);
  });

  it.each(["school", "independent"] as const)("tutor sessions on the %s path", async (path) => {
    expect((await upcomingForTutor(w.maya.id, path)).map((s) => s.id)).toEqual([w.ids[path].upcoming]);
    expect((await awaitingTutorWrapUp(w.maya.id, path)).map((s) => s.id)).toEqual([w.ids[path].past]);
  });

  it("keeps the school inbox and weekly cap to school requests and sessions", async () => {
    const inbox = await tutorInbox(w.maya.id);
    expect(inbox.requests.map((r) => r.description).sort()).toEqual(["help (school)", "inbox (school)"]);
    // Moving an independent session into this week must not change the school's weekly count.
    const independentSessions = { path: "independent" as const, tutorId: w.maya.id };
    await db.tutoringSession.updateMany({ where: independentSessions, data: { startsAt: new Date(Date.now() + 40 * 86400000) } });
    const before = await tutorWeekCount(w.maya.id);
    await db.tutoringSession.updateMany({ where: independentSessions, data: { startsAt: new Date() } });
    expect(await tutorWeekCount(w.maya.id)).toBe(before);
    // ...while a school session does count (so the assertion above can fail).
    await db.tutoringSession.update({ where: { id: w.ids.school.upcoming }, data: { startsAt: new Date(Date.now() + 40 * 86400000) } });
    const withoutSchool = await tutorWeekCount(w.maya.id);
    await db.tutoringSession.update({ where: { id: w.ids.school.upcoming }, data: { startsAt: new Date() } });
    expect(await tutorWeekCount(w.maya.id)).toBe(withoutSchool + 1);
  });
});

describe("school staff see only their school's school-path data", () => {
  it("leaves out the independent sessions, hours and reports of a tutor at their school", async () => {
    const log = await sessionLog(w.staff);
    expect(log.map((s) => s.id).sort()).toEqual([w.ids.school.upcoming, w.ids.school.past].sort());
    const hours = await hoursQueue(w.staff);
    expect(JSON.stringify(hours)).not.toContain(w.ids.independent.past);
    const reports = await reportsQueue(w.staff);
    expect(reports.map((r) => r.reason)).toEqual(["report (school)"]);
  });

  it("can't see another school at all", async () => {
    const other = await makeSchool("Other High", ["other-high.test"]);
    const outsider = await db.user.create({ data: { email: "kim@other-high.test", roles: ["staff"], schoolId: other.id, onboardedAt: new Date() } });
    expect(await sessionLog(outsider)).toEqual([]);
    expect(await reportsQueue(outsider)).toEqual([]);
  });
});

describe("Trust & Safety sees only independent-path data", () => {
  it("leaves out every school session and report", async () => {
    const log = await safetySessionLog(w.safety);
    expect(log.map((s) => s.id).sort()).toEqual([w.ids.independent.upcoming, w.ids.independent.past].sort());
    const reports = await safetyReports(w.safety);
    expect(reports.map((r) => r.reason)).toEqual(["report (independent)"]);
  });

  it("refuses school staff, and staff functions refuse Trust & Safety", async () => {
    await expect(safetySessionLog(w.staff)).rejects.toThrow("Trust & Safety only.");
    await expect(sessionLog(w.safety)).rejects.toThrow("Staff only.");
  });
});

describe("volunteer hours stay on the independent path (FEATURE_SPEC §3 rule 6)", () => {
  it("never show up in school staff's hours, session log or the tutor's school service hours", async () => {
    await db.tutoringSession.update({ where: { id: w.ids.independent.past }, data: { sessionType: "volunteer", status: "completed" } });
    await db.volunteerHourEntry.create({
      data: { tutorId: w.maya.id, sessionId: w.ids.independent.past, minutes: 60, source: "learner_confirmed", confirmedAt: new Date() },
    });
    await db.volunteerLogExport.create({
      data: { tutorId: w.maya.id, periodStart: new Date(Date.now() - 86400000 * 30), periodEnd: new Date(), totalMinutes: 60, sessionCount: 1, verifyCode: "TU-ABCD-EFGH" },
    });
    expect(JSON.stringify(await hoursQueue(w.staff))).not.toContain(w.ids.independent.past);
    expect((await sessionLog(w.staff)).map((s) => s.id)).not.toContain(w.ids.independent.past);
    const school = await tutorHours(w.maya.id);
    expect(JSON.stringify(school)).not.toContain(w.ids.independent.past);
    // Trust & Safety does see the volunteer session.
    expect((await safetySessionLog(w.safety)).find((s) => s.id === w.ids.independent.past)).toMatchObject({ volunteer: true });
  });
});
