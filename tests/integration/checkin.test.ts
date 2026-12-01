import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email/send";

const sent: Email[] = [];
vi.mock("@/server/email/send", () => ({
  sendEmail: async (e: Email) => void sent.push(e),
  sendEmailSafely: async (e: Email) => void sent.push(e),
}));

import { checkIn, checkInState, checkInWatchdog } from "@/server/services/checkin";
import { bookedView } from "@/server/services/booking";
import { upcomingForLearner, upcomingForTutor } from "@/server/services/sessions";
import { db, makeLearner, makeSchool, makeSubjects, makeTutor, resetDb } from "./helpers";

const START = new Date("2026-12-01T20:30:00Z"); // Tue 3:30 pm New York
const MIN = 60000;
const at = (min: number) => new Date(START.getTime() + min * MIN);

beforeEach(async () => {
  sent.length = 0;
  await resetDb();
});
afterAll(() => db.$disconnect());

/** One school, a learner, a tutor and an outsider, and a confirmed session at 3:30 pm. `tag` keeps a second world apart. */
async function world(format: "in_person" | "online" = "in_person", tag = "") {
  const school = await makeSchool(`Home High${tag}`, [`home${tag}.test`]);
  const [algebra] = await makeSubjects(`Algebra II${tag}`);
  const learner = await makeLearner({ email: `lea${tag}@home.test`, name: "Lea Learner", schoolId: school.id });
  const tutor = await makeTutor({ email: `tom${tag}@home.test`, name: "Tom Tutor", schoolId: school.id, subjects: { [algebra!.id]: "approved" } });
  const outsider = await makeLearner({ email: `olly${tag}@home.test`, schoolId: school.id });
  const thread = await db.thread.create({ data: { learnerId: learner.id, tutorId: tutor.id, subjectId: algebra!.id } });
  const session = await db.tutoringSession.create({
    data: {
      threadId: thread.id, learnerId: learner.id, tutorId: tutor.id, subjectId: algebra!.id, startsAt: START, durationMin: 45,
      format, locationKind: format === "online" ? "online" : "school_space", location: format === "online" ? null : "Library", status: "confirmed",
    },
  });
  return { learner, tutor, outsider, session };
}

describe("checkIn", () => {
  it("records each participant once, from 15 minutes before the start", async () => {
    const w = await world();
    await expect(checkIn(w.learner.id, w.session.id, at(-16))).rejects.toThrow(/opens 15 minutes/);
    const first = await checkIn(w.learner.id, w.session.id, at(-5));
    expect(first).toEqual({ checkedInAt: at(-5), already: false });
    // Twice changes nothing.
    expect(await checkIn(w.learner.id, w.session.id, at(2))).toEqual({ checkedInAt: at(-5), already: true });
    await checkIn(w.tutor.id, w.session.id, at(1));
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: w.session.id } })).toMatchObject({ learnerCheckInAt: at(-5), tutorCheckInAt: at(1) });
  });

  it("refuses anyone else, online sessions, cancelled sessions and ended ones", async () => {
    const w = await world();
    await expect(checkIn(w.outsider.id, w.session.id, at(0))).rejects.toThrow(/Only the two people/);
    await expect(checkIn(w.learner.id, w.session.id, at(45))).rejects.toThrow(/ended/);
    await db.tutoringSession.update({ where: { id: w.session.id }, data: { status: "cancelled" } });
    await expect(checkIn(w.learner.id, w.session.id, at(0))).rejects.toThrow(/isn't on/);
    const online = await world("online", "2");
    await expect(checkIn(online.learner.id, online.session.id, at(0))).rejects.toThrow(/in-person/);
  });
});

describe("checkInWatchdog", () => {
  it("15 minutes in with one side checked in: flags a possible no-show and nudges the other side once", async () => {
    const w = await world();
    await checkIn(w.learner.id, w.session.id, at(-2));
    expect(await checkInWatchdog(at(14))).toEqual({ flagged: 0 });
    expect(await checkInWatchdog(at(15))).toEqual({ flagged: 1 });
    expect(await checkInWatchdog(at(20))).toEqual({ flagged: 0 });
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: w.session.id } })).noShowFlaggedAt).toEqual(at(15));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "tom@home.test", subject: "Lea L. is waiting at Library" });
  });

  it("leaves sessions alone when both or neither checked in", async () => {
    const both = await world();
    await checkIn(both.learner.id, both.session.id, at(-1));
    await checkIn(both.tutor.id, both.session.id, at(0));
    expect(await checkInWatchdog(at(20))).toEqual({ flagged: 0 });
    await db.tutoringSession.update({ where: { id: both.session.id }, data: { learnerCheckInAt: null, tutorCheckInAt: null } });
    expect(await checkInWatchdog(at(20))).toEqual({ flagged: 0 });
    expect(sent).toHaveLength(0);
  });

  it("flags but doesn't nudge once the session is over", async () => {
    const w = await world();
    await checkIn(w.tutor.id, w.session.id, at(0));
    expect(await checkInWatchdog(at(50))).toEqual({ flagged: 1 });
    expect(sent).toHaveLength(0);
  });
});

describe("what pages show", () => {
  it("each side sees their own check-in and the other's; online sessions have none", async () => {
    const w = await world();
    await checkIn(w.learner.id, w.session.id, at(-5));
    const s = await db.tutoringSession.findUniqueOrThrow({ where: { id: w.session.id } });
    expect(checkInState(s, w.learner.id, "America/New_York")).toMatchObject({ me: "learner", learner: "3:25 PM", tutor: null, flagged: false });
    expect(checkInState(s, null, "America/New_York")).toMatchObject({ me: null });
    const booked = (await bookedView(w.learner.id, w.session.id))!;
    expect(booked).toMatchObject({ kind: "school_space", location: "Library", schoolName: "Home High", paid: null });
    expect(booked.checkIn?.learner).toBeTruthy();
    const online = await world("online", "2");
    expect(checkInState(online.session, online.learner.id, null)).toBeNull();
  });
});

describe("upcoming rows (dashboards and Home)", () => {
  it("carry the place and each viewer's own check-in, so the row can show Check in or Checked in", async () => {
    const w = await world();
    // A session starting in 10 minutes from the real clock (the lists use it).
    const soon = new Date(Date.now() + 10 * MIN);
    await db.tutoringSession.update({ where: { id: w.session.id }, data: { startsAt: soon } });
    await checkIn(w.tutor.id, w.session.id, new Date());
    const [mine] = await upcomingForLearner(w.learner.id, "school");
    expect(mine).toMatchObject({ locationKind: "school_space", where: "Library", priceText: null, checkIn: { me: "learner", learner: null } });
    expect(mine!.checkIn!.tutor).toBeTruthy();
    const [theirs] = await upcomingForTutor(w.tutor.id, "school");
    expect(theirs!.checkIn).toMatchObject({ me: "tutor" });
    expect(theirs!.checkIn!.tutor).toBeTruthy();
  });
});

describe("emails around in-person sessions (M7)", () => {
  it("'Check in now' goes to each student once as check-in opens, skipping anyone already checked in", async () => {
    const { sendCheckInReminders } = await import("@/server/jobs");
    const w = await world();
    expect(await sendCheckInReminders(at(-16))).toEqual({ sent: 0 });
    await checkIn(w.tutor.id, w.session.id, at(-15));
    expect(await sendCheckInReminders(at(-15))).toEqual({ sent: 1 });
    expect(sent.map((e) => [e.to, e.subject])).toEqual([["lea@home.test", "Check in now: Algebra II at Library"]]);
    expect(await sendCheckInReminders(at(-10))).toEqual({ sent: 0 });
  });

  it("the school confirm nudge asks the learner, mentioning the teacher sign-off, at the end and a day later", async () => {
    const { confirmNudges } = await import("@/server/services/independent-sessions");
    await world();
    expect(await confirmNudges(at(30))).toEqual({ sent: 0 });
    expect(await confirmNudges(at(45))).toEqual({ sent: 1 });
    expect(sent[0]).toMatchObject({ to: "lea@home.test", subject: "How did Algebra II with Tom T. go?" });
    expect(sent[0]!.text).toContain("service hours to their teacher");
    expect(await confirmNudges(at(45 + 24 * 60))).toEqual({ sent: 1 });
    expect(await confirmNudges(at(45 + 48 * 60))).toEqual({ sent: 0 });
  });
});
