// Milestone 3 (SPEC §3, §4, §8 rules 2 and 4): the profile-complete listing rule, Browse filters per path,
// independent requests (Online / Library / Either) and Match me, and the profile page's "Where we'll meet".
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/email/send", () => ({ sendEmail: async () => {}, sendEmailSafely: async () => {} }));

import type { Format } from "@prisma/client";
import { browseTutors } from "@/server/services/discovery";
import { browseIndependent, matchIndependent } from "@/server/services/independent-booking";
import { profilePageData } from "@/server/services/profile-page";
import { createRequest, myOpenRequests, respondToRequest, tutorInbox } from "@/server/services/requests";
import { db, makeLearner, makeSchool, makeSubjects, makeTutor, profileCreate, resetDb } from "./helpers";

beforeEach(async () => {
  await resetDb();
  process.env.INDEPENDENT_PATH = "on";
});
afterEach(() => {
  delete process.env.INDEPENDENT_PATH;
});
afterAll(() => db.$disconnect());

const EVERY_EVENING = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 18 * 60, endMinute: 22 * 60 }));

async function independentTutor(
  email: string,
  o: { subjectId: string; rate?: number; formats?: Format[]; libraryIds?: string[]; schoolId?: string | null; profile?: "complete" | "incomplete" | "hidden" },
) {
  const profile = profileCreate("independent", email.split("@")[0]!.replace(/^./, (c) => c.toUpperCase()) + " Tutor");
  return db.user.create({
    data: {
      email, name: profile.displayName, roles: ["tutor"], onboardedAt: new Date(), birthDate: new Date("2000-01-01"), city: "Vienna", region: "VA",
      timeZone: "America/New_York", schoolId: o.schoolId ?? null,
      paths: { create: { role: "tutor", path: "independent" } },
      windows: { create: EVERY_EVENING },
      tutorStatus: { create: {} },
      independentTutor: {
        create: { volunteerOn: false, paidOn: true, payStripeOn: true, payDirectOn: false, baseRateCents: o.rate ?? 2000, payoutAccountRef: `acct_${email}`, payoutsEnabled: true, idVerificationStatus: "verified", formats: o.formats ?? ["online"] },
      },
      independentSubjects: { create: { subjectId: o.subjectId } },
      places: o.libraryIds ? { create: o.libraryIds.map((publicPlaceId) => ({ publicPlaceId })) } : undefined,
      tutorProfiles: {
        create: { ...profile, completeness: o.profile === "incomplete" ? 80 : 100, hiddenAt: o.profile === "hidden" ? new Date() : null },
      },
    },
  });
}

async function independentLearner(email: string, schoolId: string | null = null) {
  return db.user.create({
    data: {
      email, name: "Lee Learner", roles: ["learner"], onboardedAt: new Date(), birthDate: new Date("2000-01-01"), timeZone: "America/New_York", schoolId,
      paths: { create: { role: "learner", path: "independent" } },
      windows: { create: EVERY_EVENING },
    },
  });
}

async function world() {
  const school = await makeSchool();
  const [algebra] = await makeSubjects("Algebra II");
  const oakton = await db.publicPlace.create({ data: { name: "Oakton Library", address: "10304 Lynnhaven Place", city: "Oakton", state: "VA", zip: "22124" } });
  return { school, algebra: algebra!, oakton };
}

describe("listing needs a complete, unhidden profile (rules 2 and 4)", () => {
  it("school path", async () => {
    const w = await world();
    const learner = await makeLearner({ email: "lea@test-academy.test", schoolId: w.school.id });
    const listed = await makeTutor({ email: "a@test-academy.test", name: "Ana Able", schoolId: w.school.id, subjects: { [w.algebra.id]: "approved" } });
    await makeTutor({ email: "b@test-academy.test", name: "Ben Blank", schoolId: w.school.id, subjects: { [w.algebra.id]: "approved" }, profile: false });
    const hidden = await makeTutor({ email: "c@test-academy.test", name: "Cal Hidden", schoolId: w.school.id, subjects: { [w.algebra.id]: "approved" } });
    await db.tutorProfile.updateMany({ where: { userId: hidden.id }, data: { hiddenAt: new Date() } });

    const found = await browseTutors({ id: learner.id, schoolId: w.school.id }, { inPerson: true, online: true, sameSchoolOnly: false });
    expect(found.map((t) => t.id)).toEqual([listed.id]);
    expect(found[0]).toMatchObject({ name: "Ana A.", headline: "Algebra that finally clicks" });
  });

  it("independent path", async () => {
    const w = await world();
    const learner = await independentLearner("lee@gmail.test");
    const ok = await independentTutor("ok@gmail.test", { subjectId: w.algebra.id });
    await independentTutor("draft@gmail.test", { subjectId: w.algebra.id, profile: "incomplete" });
    await independentTutor("hid@gmail.test", { subjectId: w.algebra.id, profile: "hidden" });
    const cards = await browseIndependent(learner.id, {});
    expect(cards.map((c) => c.id)).toEqual([ok.id]);
  });
});

describe("Browse filters", () => {
  it("school: When (Lunch / After school) filters by the tutor's free times", async () => {
    const w = await world();
    const learner = await makeLearner({ email: "lea@test-academy.test", schoolId: w.school.id });
    const luncher = await makeTutor({ email: "l@test-academy.test", name: "Lu Lunch", schoolId: w.school.id, subjects: { [w.algebra.id]: "approved" }, avail: [[1, 730]] });
    const later = await makeTutor({ email: "x@test-academy.test", name: "Al After", schoolId: w.school.id, subjects: { [w.algebra.id]: "approved" }, avail: [[1, 930]] });
    const viewer = { id: learner.id, schoolId: w.school.id };
    const base = { inPerson: true, online: true, sameSchoolOnly: false };
    expect((await browseTutors(viewer, { ...base, when: ["lunch"] })).map((t) => t.id)).toEqual([luncher.id]);
    expect((await browseTutors(viewer, { ...base, when: ["after_school"] })).map((t) => t.id)).toEqual([later.id]);
    expect(await browseTutors(viewer, base)).toHaveLength(2);
  });

  it("independent: How you meet (Online / At a library)", async () => {
    const w = await world();
    const learner = await independentLearner("lee@gmail.test");
    const online = await independentTutor("on@gmail.test", { subjectId: w.algebra.id, formats: ["online"] });
    const library = await independentTutor("lib@gmail.test", { subjectId: w.algebra.id, formats: ["in_person"], libraryIds: [w.oakton.id] });
    const both = await independentTutor("both@gmail.test", { subjectId: w.algebra.id, formats: ["online", "in_person"], libraryIds: [w.oakton.id] });
    const ids = async (meet: "any" | "online" | "library") => (await browseIndependent(learner.id, { meet })).map((c) => c.id).sort();
    expect(await ids("online")).toEqual([online.id, both.id].sort());
    expect(await ids("library")).toEqual([library.id, both.id].sort());
    expect(await ids("any")).toHaveLength(3);
  });
});

describe("independent requests (SPEC §4)", () => {
  it("reach only tutors who meet that way and aren't at the learner's school; replies show the rate", async () => {
    const w = await world();
    const learner = await independentLearner("lee@gmail.test", w.school.id);
    const library = await independentTutor("lib@gmail.test", { subjectId: w.algebra.id, formats: ["in_person"], libraryIds: [w.oakton.id], rate: 2200 });
    const online = await independentTutor("on@gmail.test", { subjectId: w.algebra.id, formats: ["online"] });
    const sameSchool = await independentTutor("mine@gmail.test", { subjectId: w.algebra.id, formats: ["in_person"], libraryIds: [w.oakton.id], schoolId: w.school.id });

    const { request, notified } = await createRequest(learner.id, { subjectId: w.algebra.id, description: "Factoring before Friday", path: "independent", meetPref: "library" });
    expect(notified).toBe(1);
    expect(request).toMatchObject({ path: "independent", meetPref: "library", formats: ["in_person"] });

    expect((await tutorInbox(library.id, "independent")).requests.map((r) => r.formatText)).toEqual(["At a library"]);
    expect((await tutorInbox(online.id, "independent")).requests).toEqual([]);
    expect((await tutorInbox(sameSchool.id, "independent")).requests).toEqual([]);
    // Never in a school inbox.
    expect((await tutorInbox(library.id, "school")).requests).toEqual([]);

    await expect(respondToRequest(online.id, request.id, "I can do it online")).rejects.toThrow(/meet the way they asked/);
    await respondToRequest(library.id, request.id, "Wednesday at Oakton Library works");
    const [mine] = await myOpenRequests(learner.id, "independent");
    expect(mine!.meetText).toBe("At a library");
    expect(mine!.responses[0]).toMatchObject({ tutorId: library.id, rateCents: 2200 });
    expect(await myOpenRequests(learner.id, "school")).toEqual([]);
  });

  it("need the independent path", async () => {
    const w = await world();
    const learner = await makeLearner({ email: "lea@test-academy.test", schoolId: w.school.id });
    await expect(createRequest(learner.id, { subjectId: w.algebra.id, description: "Help with factoring", path: "independent" })).rejects.toThrow(/independent path/);
  });
});

describe("Match me (independent)", () => {
  it("gives reasons: open times, rate, and where they meet (a library you picked counts extra)", async () => {
    const w = await world();
    const learner = await independentLearner("lee@gmail.test");
    await db.tutorPlace.create({ data: { tutorId: learner.id, publicPlaceId: w.oakton.id } });
    const atMyLibrary = await independentTutor("lib@gmail.test", { subjectId: w.algebra.id, formats: ["online", "in_person"], libraryIds: [w.oakton.id], rate: 2500 });
    const cheaper = await independentTutor("on@gmail.test", { subjectId: w.algebra.id, formats: ["online"], rate: 1500 });
    const matches = await matchIndependent(learner.id, w.algebra.id);
    expect(matches.map((m) => m.id)).toEqual([atMyLibrary.id, cheaper.id]);
    expect(matches[0]!.reasons).toEqual([expect.stringMatching(/open times? in the next two weeks fit your schedule/), "$25/hr", "Meets online on Google Meet or at Oakton Library"]);
    expect(matches[1]!.reasons.slice(1)).toEqual(["$15/hr", "Meets online on Google Meet"]);
  });
});

describe("profile page: Where we'll meet", () => {
  it("school spaces on the school path; Meet and libraries on the independent path", async () => {
    const w = await world();
    const tutor = await makeTutor({ email: "a@test-academy.test", name: "Ana Able", schoolId: w.school.id, subjects: { [w.algebra.id]: "approved" } });
    await db.pathProfile.create({ data: { userId: tutor.id, role: "tutor", path: "school" } });
    await db.user.update({ where: { id: tutor.id }, data: { schoolSpaces: ["Library"] } });
    expect((await profilePageData(tutor.id, "school"))!.where).toEqual({ kind: "school", schoolName: "Test Academy", spaces: ["Library"] });

    const indep = await independentTutor("lib@gmail.test", { subjectId: w.algebra.id, formats: ["online", "in_person"], libraryIds: [w.oakton.id], rate: 1800 });
    const p = (await profilePageData(indep.id, "independent"))!;
    expect(p.where).toEqual({ kind: "independent", online: true, libraries: [{ id: w.oakton.id, name: "Oakton Library", city: "Oakton" }] });
    expect(p).toMatchObject({ fromCents: 1800, idVerified: true, styles: ["Step by step"], listedComplete: true });
    // No profile on a path → no page.
    expect(await profilePageData(indep.id, "school")).toBeNull();
  });
});

describe("ratings never cross paths", () => {
  it("a tutor's school reviews don't show on their independent profile", async () => {
    const w = await world();
    const tutor = await independentTutor("both@gmail.test", { subjectId: w.algebra.id, schoolId: w.school.id });
    await db.pathProfile.create({ data: { userId: tutor.id, role: "tutor", path: "school" } });
    await db.tutorProfile.create({ data: { ...profileCreate("school"), userId: tutor.id } });
    const learner = await makeLearner({ email: "lea@test-academy.test", schoolId: w.school.id });
    const thread = await db.thread.create({ data: { learnerId: learner.id, tutorId: tutor.id, subjectId: w.algebra.id, path: "school" } });
    const s = await db.tutoringSession.create({
      data: { threadId: thread.id, learnerId: learner.id, tutorId: tutor.id, subjectId: w.algebra.id, path: "school", format: "in_person", startsAt: new Date(Date.now() - 86400000), status: "completed" },
    });
    await db.review.create({ data: { sessionId: s.id, learnerId: learner.id, tutorId: tutor.id, path: "school", reviewerLabel: "10th grader · Algebra II · Oct", stars: 5 } });

    expect((await profilePageData(tutor.id, "school"))!.rating).toEqual({ avg: 5, count: 1 });
    expect((await profilePageData(tutor.id, "independent"))!.rating).toBeNull();
    expect((await profilePageData(tutor.id, "independent"))!.sessionCount).toBe(0);
  });
});
