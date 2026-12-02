import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/email/send", () => ({ sendEmail: async () => {}, sendEmailSafely: async () => {} }));

import { completeOnboarding } from "@/server/services/onboarding";
import { profileForEditing, saveTutorProfile } from "@/server/services/tutor-profile";
import type { OnboardingInput } from "@/lib/validation/onboarding";
import { TEST_PROFILE, db, makeAccount, makeSchool, makeSubjects, resetDb, linkGmail } from "./helpers";

// The "Your profile", "Availability", "Where & when" and "Rate & payout" steps (SPEC §2, §3).

const NOW = new Date("2026-12-01T12:00:00Z");
beforeEach(async () => {
  await resetDb();
  process.env.INDEPENDENT_PATH = "on";
});
afterEach(() => {
  delete process.env.INDEPENDENT_PATH;
});
afterAll(() => db.$disconnect());

async function world() {
  const school = await db.school.update({ where: { id: (await makeSchool()).id }, data: { approvedSpaces: ["Library", "Room 204 (Math)"] } });
  const [algebra] = await makeSubjects("Algebra II");
  const oakton = await db.publicPlace.create({ data: { name: "Oakton Library", address: "10304 Lynnhaven Place", city: "Oakton", state: "VA", zip: "22124" } });
  const closed = await db.publicPlace.create({ data: { name: "Old Library", address: "1 Main St", city: "Oakton", state: "VA", zip: "22124", active: false } });
  return { school, algebra: algebra!, oakton, closed };
}

const schoolTutor = (w: Awaited<ReturnType<typeof world>>, over: Partial<OnboardingInput> = {}): OnboardingInput => ({
  role: "tutor", firstName: "Maya", lastName: "Reyes", school: { kind: "listed", schoolId: w.school.id }, grade: 12, schoolEmail: "",
  subjectKeys: [w.algebra.id], endorsements: { [w.algebra.id]: { teacherEmail: "ortiz@test-academy.test" } }, blocks: ["lunch"], format: "both",
  profile: TEST_PROFILE, schoolSpaces: ["Library"], parentEmail: "parent@example.com", ...over,
});
const indepTutor = (w: Awaited<ReturnType<typeof world>>, over: Partial<OnboardingInput> = {}): OnboardingInput => ({
  role: "tutor", path: "independent", firstName: "Arun", lastName: "Kumar", grade: null, birthDate: "2006-03-14", city: "Oakton", region: "VA",
  timeZone: "America/New_York", subjectKeys: [w.algebra.id], blocks: ["evening"], format: "online",
  profile: { ...TEST_PROFILE, locationText: "Oakton, VA" }, meet: "both", libraryIds: [w.oakton.id],
  // Paid through TierUp (Stripe), with the payout choices.
  volunteerOn: false, paidOn: true, payDirectOn: false, payStripeOn: true, rateCents: 1800,
  payoutProvider: "debit_instant", payoutSchedule: "monthly", ...over,
});

describe("school tutor sign-up", () => {
  it("saves a complete profile and the school spaces they picked (only approved ones)", async () => {
    const w = await world();
    const a = await makeAccount("maya@gmail.test");
    await completeOnboarding(a.id, schoolTutor(w, { schoolSpaces: ["Library", "Basement"] }), NOW);
    const p = await db.tutorProfile.findUniqueOrThrow({ where: { userId_path: { userId: a.id, path: "school" } } });
    expect(p).toMatchObject({ displayName: "Tia T.", headline: TEST_PROFILE.headline, completeness: 100, locationText: null, teachingStyles: ["step_by_step"] });
    expect((await db.user.findUniqueOrThrow({ where: { id: a.id } })).schoolSpaces).toEqual(["Library"]);
  });

  it("needs a profile and at least one school space", async () => {
    const w = await world();
    const a = await makeAccount("maya@gmail.test");
    await expect(completeOnboarding(a.id, schoolTutor(w, { profile: undefined }), NOW)).rejects.toThrow(/tutor profile/);
    await expect(completeOnboarding(a.id, schoolTutor(w, { schoolSpaces: [] }), NOW)).rejects.toThrow(/school space/);
    expect(await db.user.count({ where: { onboardedAt: { not: null } } })).toBe(0);
  });
});

describe("independent tutor sign-up", () => {
  it("saves the profile, how they meet, their libraries, rate and payout choices", async () => {
    const w = await world();
    const a = await makeAccount("arun@gmail.test");
    await linkGmail(a.id);
    const r = await completeOnboarding(a.id, indepTutor(w), NOW);
    expect(r.redirectTo).toBe("/dashboard/setup");
    const user = await db.user.findUniqueOrThrow({ where: { id: a.id }, include: { independentTutor: true, places: true, tutorProfiles: true } });
    expect(user.formats).toEqual(["online", "in_person"]);
    expect(user.places.map((p) => p.publicPlaceId)).toEqual([w.oakton.id]);
    expect(user.independentTutor).toMatchObject({ baseRateCents: 1800, formats: ["online", "in_person"], payoutProvider: "debit_instant", payoutSchedule: "monthly", payoutsEnabled: false });
    expect(user.tutorProfiles).toHaveLength(1);
    expect(user.tutorProfiles[0]).toMatchObject({ path: "independent", locationText: "Oakton, VA", completeness: 100 });
  });

  it("needs a library to meet in person, and only active ones", async () => {
    const w = await world();
    const a = await makeAccount("arun@gmail.test");
    await linkGmail(a.id);
    await expect(completeOnboarding(a.id, indepTutor(w, { meet: "in_person", libraryIds: [] }), NOW)).rejects.toThrow(/library/);
    await expect(completeOnboarding(a.id, indepTutor(w, { libraryIds: [w.closed.id] }), NOW)).rejects.toThrow(/isn't available/);
    // Online only: libraries are ignored.
    await completeOnboarding(a.id, indepTutor(w, { meet: "online", libraryIds: [w.oakton.id] }), NOW);
    expect(await db.tutorPlace.count()).toBe(0);
  });

  it("checks the rate range and needs a city or area on the profile", async () => {
    const w = await world();
    const a = await makeAccount("arun@gmail.test");
    await linkGmail(a.id);
    await expect(completeOnboarding(a.id, indepTutor(w, { rateCents: 900 }), NOW)).rejects.toThrow(/\$10–\$150/);
    await expect(completeOnboarding(a.id, indepTutor(w, { rateCents: 1850 }), NOW)).rejects.toThrow(/whole-dollar/);
    await expect(completeOnboarding(a.id, indepTutor(w, { profile: { ...TEST_PROFILE, locationText: "" } }), NOW)).rejects.toThrow(/city or area/);
  });
});

describe("independent learner sign-up", () => {
  it("saves how they want to meet and the libraries near them", async () => {
    const w = await world();
    const a = await makeAccount("taylor@gmail.test");
    await linkGmail(a.id);
    await completeOnboarding(a.id, {
      role: "learner", path: "independent", firstName: "Taylor", lastName: "Wu", grade: 11, birthDate: "2005-01-01", city: "Vienna", region: "VA",
      timeZone: "America/New_York", subjectKeys: [w.algebra.id], blocks: ["evening"], format: "online", meet: "in_person", libraryIds: [w.oakton.id],
    }, NOW);
    const user = await db.user.findUniqueOrThrow({ where: { id: a.id }, include: { places: true, tutorProfiles: true } });
    expect(user.formats).toEqual(["in_person"]);
    expect(user.places).toHaveLength(1);
    expect(user.tutorProfiles).toEqual([]);
  });
});

describe("contact details in a profile are refused (SPEC §3 moderation)", () => {
  it.each([
    ["headline", { headline: "Text me 202-555-0143" }, /phone number/],
    ["bio", { bio: "Email me at maya.r@gmail.com for sessions, it's quicker than the app." }, /email address/],
    ["bio", { bio: "Follow @maya_studies for practice problems and study tips every week." }, /social handle/],
    ["bio", { bio: "Skip the fee and pay me directly on venmo, sessions are cheaper that way." }, /payment outside TierUp/],
  ])("in the %s", async (_field, patch, message) => {
    const w = await world();
    const a = await makeAccount("maya@gmail.test");
    await expect(completeOnboarding(a.id, schoolTutor(w, { profile: { ...TEST_PROFILE, ...patch } }), NOW)).rejects.toThrow(message);
    expect(await db.tutorProfile.count()).toBe(0);
  });
});

describe("Edit profile", () => {
  it("updates the profile and recomputes completeness; a new path starts from the other path's profile", async () => {
    const w = await world();
    const a = await makeAccount("maya@gmail.test");
    await completeOnboarding(a.id, schoolTutor(w), NOW);
    await saveTutorProfile(a.id, "school", { ...TEST_PROFILE, headline: "Precalc too" });
    expect((await db.tutorProfile.findUniqueOrThrow({ where: { userId_path: { userId: a.id, path: "school" } } })).headline).toBe("Precalc too");
    await expect(saveTutorProfile(a.id, "school", { ...TEST_PROFILE, bio: "Too short" })).rejects.toThrow(/at least 40/);

    const draft = await profileForEditing(a.id, "independent");
    expect(draft).toMatchObject({ exists: false, headline: "Precalc too", displayName: TEST_PROFILE.displayName });
  });
});

describe("repeated contact details (auto-flag, decided 2026-12-01)", () => {
  it("the 3rd refused save in 24 hours files one automatic report to that path's team", async () => {
    const u = await db.user.create({ data: { email: "flag@gmail.test", name: "Flo Flag", roles: ["tutor"] } });
    const bad = { ...TEST_PROFILE, locationText: "Austin, TX", bio: "Text me at 571-555-0123 and we can skip the fees, I tutor a lot." };
    for (let i = 0; i < 2; i++) await expect(saveTutorProfile(u.id, "independent", bad)).rejects.toThrow(/phone number/);
    expect(await db.report.count()).toBe(0);
    await expect(saveTutorProfile(u.id, "independent", bad)).rejects.toThrow(/phone number/);
    const [report] = await db.report.findMany();
    expect(report).toMatchObject({ automatic: true, againstUserId: u.id, path: "independent", reporterId: null });
    expect(report!.reason).toMatch(/^Repeated contact details in their tutor profile/);
    expect(report!.reason).toContain("571-555-0123");
    // More tries the same day don't pile up reports.
    await expect(saveTutorProfile(u.id, "independent", bad)).rejects.toThrow(/phone number/);
    expect(await db.report.count()).toBe(1);
  });
});
