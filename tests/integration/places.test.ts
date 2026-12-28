import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setPlacesProvider } from "@/server/integrations/places";
import { FakePlacesProvider } from "@/server/integrations/places/fake";
import type { FoundLibrary } from "@/server/integrations/places/types";
import { isPublicLibrary, librariesNear, SEARCH_LIMIT } from "@/server/services/places";
import { saveWhereWeMeet, whereWeMeetView } from "@/server/services/where-we-meet";
import { FAIRFAX_LIBRARIES } from "../../prisma/seed/libraries";
import { db, resetDb } from "./helpers";

// Libraries near an address (PLAN-nearby-libraries.md): the search, what's saved, and Settings › Where & when.

let fake: FakePlacesProvider;

beforeEach(async () => {
  await resetDb();
  fake = new FakePlacesProvider();
  setPlacesProvider(fake);
  // The curated FCPL list, as the catalog seed loads it (Kingstowne inactive).
  await db.publicPlace.createMany({ data: FAIRFAX_LIBRARIES.map(({ active, ...l }) => ({ ...l, state: "VA" as const, active: active ?? true })) });
});
afterAll(() => db.$disconnect());

async function person(email = "tia@gmail.test", roles: ("tutor" | "learner")[] = ["tutor"]) {
  return db.user.create({ data: { email, roles, onboardedAt: new Date(), paths: { create: { role: roles[0]!, path: "independent" } } } });
}

const found = (over: Partial<FoundLibrary>): FoundLibrary => ({
  googlePlaceId: "g-1",
  name: "Some Library",
  address: "1 Main St",
  city: "Austin",
  state: "TX",
  zip: "78701",
  lat: 30.27,
  lng: -97.74,
  types: ["library"],
  businessStatus: "OPERATIONAL",
  ...over,
});

describe("libraries near an address", () => {
  it("lists active libraries within 10 miles, nearest first, with distances", async () => {
    const u = await person();
    const r = await librariesNear(u.id, { text: "10304 Lynnhaven Pl, Oakton, VA 22124" });
    if (r.status !== "found") throw new Error(r.status);
    expect(r.libraries[0]).toMatchObject({ name: "Oakton Library", miles: 0 });
    expect(r.libraries.every((l) => l.miles <= 10)).toBe(true);
    expect(r.libraries.map((l) => l.miles)).toEqual([...r.libraries.map((l) => l.miles)].sort((a, b) => a - b));
    // Lorton is about 15 miles from Oakton; Kingstowne is inactive.
    expect(r.libraries.map((l) => l.name)).not.toContain("Lorton Library");
    expect(r.libraries.map((l) => l.name)).not.toContain("Kingstowne Regional Library");
  });

  it("works for any US address, and says when there are none nearby yet", async () => {
    const u = await person();
    expect(await librariesNear(u.id, { text: "Austin, TX" })).toEqual({ status: "found", libraries: [] });
    expect(await librariesNear(u.id, { text: "somewhere that doesn't exist" })).toEqual({ status: "not_found" });
    // Outside the US (London), even from the browser's location.
    expect(await librariesNear(u.id, { lat: 51.5, lng: -0.12 })).toEqual({ status: "not_found" });
  });

  it("saves Google's public libraries and offers them; leaves out campus, school, private and closed ones", async () => {
    const u = await person();
    fake.libraries = [
      found({ googlePlaceId: "g-central", name: "Austin Central Library", lat: 30.2655, lng: -97.7514 }),
      found({ googlePlaceId: "g-ut", name: "Perry-Castañeda Library", types: ["library", "university"], lat: 30.283, lng: -97.738 }),
      found({ googlePlaceId: "g-law", name: "Tarlton Law Library", lat: 30.288, lng: -97.731 }),
      found({ googlePlaceId: "g-lfl", name: "Little Free Library", lat: 30.27, lng: -97.75 }),
      found({ googlePlaceId: "g-closed", name: "Old Branch Library", businessStatus: "CLOSED_PERMANENTLY", lat: 30.26, lng: -97.74 }),
      found({ googlePlaceId: "g-far", name: "Round Rock Public Library", lat: 30.5083, lng: -97.6789 }),
    ];
    const r = await librariesNear(u.id, { text: "78701" });
    if (r.status !== "found") throw new Error(r.status);
    expect(r.libraries.map((l) => l.name)).toEqual(["Austin Central Library"]);
    expect(await db.publicPlace.findUniqueOrThrow({ where: { googlePlaceId: "g-central" } })).toMatchObject({ source: "google", state: "TX", city: "Austin", active: true });
    expect(await db.publicPlace.count({ where: { googlePlaceId: { in: ["g-ut", "g-law", "g-lfl", "g-closed"] } } })).toBe(0);
    // A second search doesn't save it twice.
    await librariesNear(u.id, { text: "78701" });
    expect(await db.publicPlace.count({ where: { name: "Austin Central Library" } })).toBe(1);
  });

  it("links a Google result to the library already on file instead of adding a copy, and keeps a turned-off one off", async () => {
    const u = await person();
    fake.libraries = [
      found({ googlePlaceId: "g-oakton", name: "Oakton Library - Fairfax County Public Library", city: "Oakton", state: "VA", lat: 38.88396, lng: -77.30255 }),
      found({ googlePlaceId: "g-kingstowne", name: "Kingstowne Library", city: "Alexandria", state: "VA", lat: 38.763716, lng: -77.155444 }),
    ];
    await librariesNear(u.id, { text: "22124" });
    await librariesNear(u.id, { lat: 38.7637, lng: -77.1554 });
    const oakton = await db.publicPlace.findMany({ where: { lat: { gte: 38.88, lte: 38.89 }, lng: { gte: -77.31, lte: -77.29 } } });
    expect(oakton).toHaveLength(1);
    expect(oakton[0]).toMatchObject({ name: "Oakton Library", googlePlaceId: "g-oakton", source: "curated" });
    expect(await db.publicPlace.findUniqueOrThrow({ where: { googlePlaceId: "g-kingstowne" } })).toMatchObject({ name: "Kingstowne Regional Library", active: false });
  });

  it("still lists saved libraries when Google can't be reached for the library search, and says so when it can't find the address", async () => {
    const u = await person();
    const r = await librariesNear(u.id, { lat: 38.884, lng: -77.3025 });
    expect(r.status).toBe("found");
    fake.down = true;
    expect(await librariesNear(u.id, { text: "22124" })).toEqual({ status: "unavailable" });
  });

  it("limits searches per person", async () => {
    const u = await person();
    const now = new Date("2026-12-27T15:00:00Z");
    for (let i = 0; i < SEARCH_LIMIT; i++) await librariesNear(u.id, { text: "22124" }, now);
    await expect(librariesNear(u.id, { text: "22124" }, now)).rejects.toThrow(/a lot of searches/);
    const other = await person("sam@gmail.test");
    expect((await librariesNear(other.id, { text: "22124" }, now)).status).toBe("found");
  });

  it("never stores the address", async () => {
    const u = await person();
    const before = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    await librariesNear(u.id, { text: "10304 Lynnhaven Pl, Oakton, VA 22124" });
    const after = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(after).toEqual(before);
    const text = JSON.stringify(await db.publicPlace.findMany()) + JSON.stringify(await db.rateLimit.findMany());
    expect(text).not.toContain("Lynnhaven Pl, Oakton");
  });

  it("knows a public library from a campus or school one", () => {
    const lib = (name: string, types = ["library"]) => ({ name, types, businessStatus: "OPERATIONAL" });
    expect(isPublicLibrary(lib("Reston Regional Library"))).toBe(true);
    expect(isPublicLibrary(lib("Martin Luther King Jr. Memorial Library"))).toBe(true);
    expect(isPublicLibrary(lib("Fenwick Library", ["library", "university"]))).toBe(false);
    expect(isPublicLibrary(lib("Thomas Jefferson High School Library"))).toBe(false);
    expect(isPublicLibrary(lib("George Mason University Law Library"))).toBe(false);
    expect(isPublicLibrary({ name: "Burke Centre Library", types: ["library"], businessStatus: "CLOSED_TEMPORARILY" })).toBe(false);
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
