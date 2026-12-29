import { describe, expect, it } from "vitest";
import { boundingBox, milesBetween, milesText } from "@/lib/geo";
import { surveyLibrariesNear, zipCenter } from "@/server/library-data";

// Libraries near a ZIP code (PLAN-nearby-libraries.md §9): distances, and the Census and IMLS data shipped with the app.

const OAKTON = { lat: 38.8839576, lng: -77.3025467 };
const PATRICK_HENRY = { lat: 38.8871875, lng: -77.2439375 };
const RESTON = { lat: 38.961687, lng: -77.358419 };

describe("distances", () => {
  it("measures straight-line miles", () => {
    expect(milesBetween(OAKTON, OAKTON)).toBe(0);
    expect(milesBetween(OAKTON, PATRICK_HENRY)).toBeCloseTo(3.15, 1);
    expect(milesBetween(OAKTON, RESTON)).toBeCloseTo(6.0, 0);
    // New York to Los Angeles is about 2,450 miles.
    expect(milesBetween({ lat: 40.7128, lng: -74.006 }, { lat: 34.0522, lng: -118.2437 })).toBeGreaterThan(2400);
  });

  it("the box holds every point within the radius", () => {
    const box = boundingBox(OAKTON, 10);
    for (const [dLat, dLng] of [[0.144, 0], [-0.144, 0], [0, 0.185], [0, -0.185]]) {
      const p = { lat: OAKTON.lat + dLat, lng: OAKTON.lng + dLng };
      expect(milesBetween(OAKTON, p)).toBeLessThan(10);
      expect(p.lat >= box.minLat && p.lat <= box.maxLat && p.lng >= box.minLng && p.lng <= box.maxLng).toBe(true);
    }
  });

  it("writes miles for people", () => {
    expect(milesText(0.43)).toBe("0.4 mi");
    expect(milesText(2.349)).toBe("2.3 mi");
    expect(milesText(12.4)).toBe("12 mi");
  });
});

describe("the ZIP code and library data", () => {
  it("knows the center of every US ZIP code, and nothing else", async () => {
    const oakton = await zipCenter("22124");
    expect(milesBetween(oakton!, OAKTON)).toBeLessThan(3);
    expect(await zipCenter("99501")).not.toBeNull(); // Anchorage
    expect(await zipCenter("96813")).not.toBeNull(); // Honolulu
    expect(await zipCenter("00000")).toBeNull();
    expect(await zipCenter("2214")).toBeNull();
  });

  it("finds public libraries anywhere in the US, within the radius", async () => {
    const austin = (await zipCenter("78701"))!;
    const near = await surveyLibrariesNear(austin, 10);
    expect(near.length).toBeGreaterThan(5);
    expect(near.every((l) => l.state === "TX" && milesBetween(austin, l) <= 10)).toBe(true);
    expect(near.map((l) => l.name)).toContain("Austin Public Library");
  });

  it("leaves out Fairfax County's branches (TierUp lists those itself), bookmobiles, and outlets that aren't a library to meet in", async () => {
    const near = await surveyLibrariesNear(OAKTON, 10);
    expect(near.some((l) => l.sourceId.startsWith("VA0026-"))).toBe(false);
    expect(near.map((l) => l.name)).toContain("Mary Riley Styles Public Library");
    const all = await surveyLibrariesNear({ lat: 39.5, lng: -98.35 }, 5000);
    expect(all.length).toBeGreaterThan(15000);
    expect(all.filter((l) => /\b(bookmobile|law library|talking books?|access services)\b/i.test(l.name))).toEqual([]);
    expect(new Set(all.map((l) => l.state)).size).toBe(51);
  });
});
