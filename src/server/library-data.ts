import "server-only";
import { boundingBox, milesBetween, type Point } from "@/lib/geo";

// The two public-domain files behind the ZIP code library search (PLAN-nearby-libraries.md §9), shipped with the
// app and read on first use: the Census ZIP code centers and the IMLS list of US public libraries. Built by
// `npm run places:data` (scripts/places-data.ts). Nothing is sent outside TierUp.

/** A public library from the IMLS survey, before it's saved as a PublicPlace. */
export type SurveyLibrary = { sourceId: string; name: string; address: string; city: string; state: string; zip: string; lat: number; lng: number };

/** [id, name, street, city, state, zip, lat, lng], as scripts/places-data.ts writes them. */
type Row = [string, string, string, string, string, string, number, number];

/**
 * Library systems whose branches TierUp lists by hand (prisma/seed/libraries.ts), so the survey's copies are left
 * out: Fairfax County Public Library (VA0026), where the survey still has old addresses for some branches.
 */
export const CURATED_SYSTEMS = ["VA0026"];

let zips: Record<string, [number, number]> | null = null;
let libraries: Row[] | null = null;

/** The center of a 5-digit US ZIP code, or null when there's no such ZIP code. */
export async function zipCenter(zip: string): Promise<Point | null> {
  zips ??= (await import("./data/zip-centers.json")).default as unknown as Record<string, [number, number]>;
  const c = zips[zip];
  return c ? { lat: c[0], lng: c[1] } : null;
}

/** The survey's public libraries within `miles` of a point, curated systems left out. */
export async function surveyLibrariesNear(center: Point, miles: number): Promise<SurveyLibrary[]> {
  libraries ??= (await import("./data/us-libraries.json")).default as unknown as Row[];
  const box = boundingBox(center, miles);
  return libraries
    .filter(([id, , , , , , lat, lng]) => lat >= box.minLat && lat <= box.maxLat && lng >= box.minLng && lng <= box.maxLng && !CURATED_SYSTEMS.some((s) => id.startsWith(`${s}-`)))
    .map(([sourceId, name, address, city, state, zip, lat, lng]) => ({ sourceId, name, address, city, state, zip, lat, lng }))
    .filter((l) => milesBetween(center, l) <= miles);
}
