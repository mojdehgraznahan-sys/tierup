import { afterEach, describe, expect, it, vi } from "vitest";
import { boundingBox, milesBetween, milesText } from "@/lib/geo";
import { GooglePlacesProvider, toFound } from "@/server/integrations/places/google";
import { PlacesUnavailableError } from "@/server/integrations/places/types";

// Libraries near an address (PLAN-nearby-libraries.md): distances, and reading Google's answers.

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

const place = (over: Record<string, unknown> = {}) => ({
  id: "ChIJ-oakton",
  displayName: { text: "Oakton Library" },
  formattedAddress: "10304 Lynnhaven Pl, Oakton, VA 22124, USA",
  location: { latitude: 38.884, longitude: -77.3025 },
  businessStatus: "OPERATIONAL",
  types: ["library", "point_of_interest"],
  addressComponents: [
    { longText: "10304", types: ["street_number"] },
    { longText: "Lynnhaven Place", types: ["route"] },
    { longText: "Oakton", types: ["locality"] },
    { longText: "Virginia", shortText: "VA", types: ["administrative_area_level_1"] },
    { longText: "United States", shortText: "US", types: ["country"] },
    { longText: "22124", types: ["postal_code"] },
  ],
  ...over,
});

describe("reading Google Places results", () => {
  it("turns a result into a library", () => {
    expect(toFound(place())).toEqual({
      googlePlaceId: "ChIJ-oakton",
      name: "Oakton Library",
      address: "10304 Lynnhaven Place",
      city: "Oakton",
      state: "VA",
      zip: "22124",
      lat: 38.884,
      lng: -77.3025,
      types: ["library", "point_of_interest"],
      businessStatus: "OPERATIONAL",
    });
  });

  it("skips results outside the US or without a location", () => {
    const canada = place({ addressComponents: [{ longText: "Canada", shortText: "CA", types: ["country"] }, { shortText: "ON", types: ["administrative_area_level_1"] }] });
    expect(toFound(canada)).toBeNull();
    expect(toFound(place({ location: undefined }))).toBeNull();
  });
});

describe("the Google provider", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (body: unknown, status = 200) => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  it("geocodes in the US only, and reads 'nothing found' as null", async () => {
    const google = new GooglePlacesProvider("test-key");
    const fetch = stub({ status: "OK", results: [{ geometry: { location: { lat: 30.27, lng: -97.74 } } }] });
    expect(await google.geocode("Austin, TX")).toEqual({ lat: 30.27, lng: -97.74 });
    const url = new URL(String((fetch.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get("components")).toBe("country:US");
    stub({ status: "ZERO_RESULTS", results: [] });
    expect(await google.geocode("nowhere at all")).toBeNull();
  });

  it("reports Google refusing or failing as 'unavailable', without the address in the error", async () => {
    const google = new GooglePlacesProvider("test-key");
    stub({ status: "REQUEST_DENIED" });
    const err = await google.geocode("12 Secret Lane, Vienna VA").catch((e) => e);
    expect(err).toBeInstanceOf(PlacesUnavailableError);
    expect(String(err.message)).not.toContain("Secret");
    stub({}, 500);
    await expect(google.nearbyLibraries(OAKTON, 16093)).rejects.toBeInstanceOf(PlacesUnavailableError);
  });

  it("asks Places for libraries within the radius, nearest first", async () => {
    const google = new GooglePlacesProvider("test-key");
    const fetch = stub({ places: [place()] });
    const found = await google.nearbyLibraries(OAKTON, 16093.44);
    expect(found.map((f) => f.name)).toEqual(["Oakton Library"]);
    const body = JSON.parse(String(((fetch.mock.calls[0] as unknown[])[1] as RequestInit).body));
    expect(body).toMatchObject({ includedTypes: ["library"], rankPreference: "DISTANCE", locationRestriction: { circle: { radius: 16093.44 } } });
  });
});
