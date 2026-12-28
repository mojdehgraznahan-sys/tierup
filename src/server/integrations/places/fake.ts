import type { Point } from "@/lib/geo";
import { milesBetween, METERS_PER_MILE } from "@/lib/geo";
import { FAIRFAX_LIBRARIES } from "../../../../prisma/seed/libraries";
import type { FoundLibrary, PlacesProvider } from "./types";

// For tests and local development without GOOGLE_MAPS_API_KEY. It knows the ZIP codes and towns of the seeded
// FCPL libraries, a few places elsewhere, and "lat, lng" text. Nearby search returns `libraries` (none unless a
// test sets them), so locally only the libraries already in the database are offered.

const KNOWN: Record<string, Point> = {
  "austin, tx": { lat: 30.2672, lng: -97.7431 },
  "78701": { lat: 30.2672, lng: -97.7431 },
  "portland, or": { lat: 45.5152, lng: -122.6784 },
  "97205": { lat: 45.5152, lng: -122.6784 },
};
for (const l of FAIRFAX_LIBRARIES) {
  KNOWN[l.zip] ??= { lat: l.lat, lng: l.lng };
  KNOWN[`${l.city.toLowerCase()}, va`] ??= { lat: l.lat, lng: l.lng };
  KNOWN[l.city.toLowerCase()] ??= { lat: l.lat, lng: l.lng };
}

export class FakePlacesProvider implements PlacesProvider {
  /** What nearby searches return (filtered by distance). Tests set this. */
  libraries: FoundLibrary[] = [];
  /** Throws on every call, to test "Google can't be reached". */
  down = false;
  geocoded = 0;

  async geocode(text: string): Promise<Point | null> {
    if (this.down) throw new (await import("./types")).PlacesUnavailableError("fake: down");
    this.geocoded++;
    const t = text.trim().toLowerCase();
    const coords = t.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coords) return { lat: Number(coords[1]), lng: Number(coords[2]) };
    const zip = t.match(/\b(\d{5})\b/)?.[1];
    if (zip && KNOWN[zip]) return KNOWN[zip]!;
    const key = Object.keys(KNOWN).find((k) => !/^\d+$/.test(k) && t.includes(k));
    return key ? KNOWN[key]! : null;
  }

  async nearbyLibraries(center: Point, radiusMeters: number): Promise<FoundLibrary[]> {
    if (this.down) throw new (await import("./types")).PlacesUnavailableError("fake: down");
    return this.libraries
      .filter((l) => milesBetween(center, l) * METERS_PER_MILE <= radiusMeters)
      .sort((a, b) => milesBetween(center, a) - milesBetween(center, b));
  }
}
