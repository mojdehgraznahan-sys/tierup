import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { librariesNear, SEARCH_LIMIT } from "@/server/services/places";
import { saveWhereWeMeet, whereWeMeetView } from "@/server/services/where-we-meet";
import { FAIRFAX_LIBRARIES } from "../../prisma/seed/libraries";
import { db, resetDb } from "./helpers";

// Libraries near a ZIP code (PLAN-nearby-libraries.md §9): the search, what's saved, and Settings › Where & when.

beforeEach(async () => {
  await resetDb();
  // The curated FCPL list, as the catalog seed loads it (Kingstowne inactive).
  await db.publicPlace.createMany({ data: FAIRFAX_LIBRARIES.map(({ active, ...l }) => ({ ...l, state: "VA" as const, active: active ?? true })) });
});
afterAll(() => db.$disconnect());

async function person(email = "tia@gmail.test", roles: ("tutor" | "learner")[] = ["tutor"]) {
  return db.user.create({ data: { email, roles, onboardedAt: new Date(), paths: { create: { role: roles[0]!, path: "independent" } } } });
}

describe("libraries near a ZIP code", () => {
  it("lists active libraries within 10 miles, nearest first, with distances; Fairfax's own list, not the survey's copies", async () => {
    const u = await person();
    const r = await librariesNear(u.id, { zip: "22124" });
    if (r.status !== "found") throw new Error(r.status);
    const names = r.libraries.map((l) => l.name);
    expect(names).toContain("Oakton Library");
    expect(r.libraries.every((l) => l.miles <= 10)).toBe(true);
    expect(r.libraries.map((l) => l.miles)).toEqual([...r.libraries.map((l) => l.miles)].sort((a, b) => a - b));
    // Lorton is about 14 miles away; Kingstowne is turned off; the survey's FCPL rows are left out.
    expect(names).not.toContain("Lorton Library");
    expect(names).not.toContain("Kingstowne Regional Library");
    expect(names).not.toContain("Oakton Community Library");
    // Libraries outside Fairfax County come from the survey and are saved.
    expect(names).toContain("Mary Riley Styles Public Library");
    expect(await db.publicPlace.findFirstOrThrow({ where: { name: "Mary Riley Styles Public Library" } })).toMatchObject({ source: "imls", state: "VA", city: "Falls Church", active: true });
    expect(await db.publicPlace.count({ where: { sourceId: { startsWith: "VA0026-" } } })).toBe(0);
  });

  it("works for any US ZIP code, saves each library once, and says when there's no such ZIP code", async () => {
    const u = await person();
    const r = await librariesNear(u.id, { zip: "78701" });
    if (r.status !== "found") throw new Error(r.status);
    expect(r.libraries.length).toBeGreaterThan(5);
    expect(r.libraries.every((l) => l.state === "TX")).toBe(true);
    const saved = await db.publicPlace.count({ where: { source: "imls" } });
    await librariesNear(u.id, { zip: "78701" });
    expect(await db.publicPlace.count({ where: { source: "imls" } })).toBe(saved);
    expect(await librariesNear(u.id, { zip: "00000" })).toEqual({ status: "not_found" });
    await expect(librariesNear(u.id, { zip: "2214" })).rejects.toThrow(/5-digit ZIP code/);
  });

  it("keeps a library TierUp turned off, off", async () => {
    const u = await person();
    const first = await librariesNear(u.id, { zip: "78701" });
    if (first.status !== "found") throw new Error(first.status);
    const off = first.libraries[0]!;
    await db.publicPlace.update({ where: { id: off.id }, data: { active: false } });
    const again = await librariesNear(u.id, { zip: "78701" });
    if (again.status !== "found") throw new Error(again.status);
    expect(again.libraries.map((l) => l.id)).not.toContain(off.id);
    expect((await db.publicPlace.findUniqueOrThrow({ where: { id: off.id } })).active).toBe(false);
  });

  it("limits searches per person", async () => {
    const u = await person();
    const now = new Date("2026-12-27T15:00:00Z");
    for (let i = 0; i < SEARCH_LIMIT; i++) await librariesNear(u.id, { zip: "22124" }, now);
    await expect(librariesNear(u.id, { zip: "22124" }, now)).rejects.toThrow(/a lot of searches/);
    const other = await person("sam@gmail.test");
    expect((await librariesNear(other.id, { zip: "22124" }, now)).status).toBe("found");
  });

  it("never stores the ZIP code", async () => {
    const u = await person();
    const before = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    await librariesNear(u.id, { zip: "20190" });
    expect(await db.user.findUniqueOrThrow({ where: { id: u.id } })).toEqual(before);
    expect(JSON.stringify(await db.rateLimit.findMany())).not.toContain("20190");
  });
});

describe("Settings › Where & when", () => {
  const ids = async (...names: string[]) => (await db.publicPlace.findMany({ where: { name: { in: names } }, orderBy: { name: "asc" } })).map((p) => p.id);

  it("a tutor changes how they meet and their libraries", async () => {
    const u = await person();
    await db.independentTutorProfile.create({ data: { tutorId: u.id, formats: ["online"] } });
    const [oakton, patrick] = await ids("Oakton Library", "Patrick Henry Library");
    await expect(saveWhereWeMeet(u.id, { meet: "in_person", libraryIds: [] })).rejects.toThrow(/at least one library/);
    await saveWhereWeMeet(u.id, { meet: "both", libraryIds: [oakton!, patrick!] });
    expect((await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: u.id } })).formats).toEqual(["online", "in_person"]);
    expect(await whereWeMeetView(u.id)).toMatchObject({ meet: "both", libraries: [{ name: "Oakton Library" }, { name: "Patrick Henry Library" }] });
    await saveWhereWeMeet(u.id, { meet: "in_person", libraryIds: [patrick!] });
    expect((await whereWeMeetView(u.id)).libraries.map((l) => l.name)).toEqual(["Patrick Henry Library"]);
    // Online only clears the libraries.
    await saveWhereWeMeet(u.id, { meet: "online", libraryIds: [patrick!] });
    expect(await whereWeMeetView(u.id)).toEqual({ meet: "online", libraries: [] });
  });

  it("refuses inactive libraries, and accounts without the independent path", async () => {
    const u = await person();
    await db.independentTutorProfile.create({ data: { tutorId: u.id, formats: ["online"] } });
    const [kingstowne] = await ids("Kingstowne Regional Library");
    await expect(saveWhereWeMeet(u.id, { meet: "in_person", libraryIds: [kingstowne!] })).rejects.toThrow(/isn't available/);
    const school = await db.user.create({ data: { email: "s@school.test", roles: ["learner"], onboardedAt: new Date(), paths: { create: { role: "learner", path: "school" } } } });
    await expect(saveWhereWeMeet(school.id, { meet: "online", libraryIds: [] })).rejects.toThrow(/independent path/);
  });

  it("a learner can pick libraries, or none", async () => {
    const u = await person("lee@gmail.test", ["learner"]);
    const [reston] = await ids("Reston Regional Library");
    await saveWhereWeMeet(u.id, { meet: "in_person", libraryIds: [] });
    await saveWhereWeMeet(u.id, { meet: "both", libraryIds: [reston!] });
    expect(await whereWeMeetView(u.id)).toMatchObject({ meet: "both", libraries: [{ name: "Reston Regional Library" }] });
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).formats).toEqual(["online", "in_person"]);
  });
});
