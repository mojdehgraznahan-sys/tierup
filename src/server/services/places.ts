import "server-only";
import { Prisma, UsState } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { consume } from "@/server/rate-limit";
import { getPlacesProvider, PlacesUnavailableError, type FoundLibrary } from "@/server/integrations/places";
import { boundingBox, METERS_PER_MILE, milesBetween, RADIUS_MILES, type Point } from "@/lib/geo";

// Libraries near an address (PLAN-nearby-libraries.md, decisions §7). Any US address: Google finds the point and
// the libraries around it, and each public one is saved as a PublicPlace so booking, directions and check-in work
// as they do for the curated FCPL list. The typed address is never stored or logged.

export type NearbyLibrary = { id: string; name: string; city: string; state: string; miles: number };

export type NearbyResult =
  | { status: "found"; libraries: NearbyLibrary[] }
  | { status: "not_found" }
  /** Google couldn't be reached: the page suggests Online or trying again. */
  | { status: "unavailable" };

/** Lookups per person per hour. */
export const SEARCH_LIMIT = 30;
const HOUR = 3600000;
/** A Google result this close to a library already on file is that library (names often differ slightly). */
const SAME_PLACE_MILES = 0.1;

export const nearbyQuery = z.union([
  z.object({ text: z.string().trim().min(3, "Type an address or a ZIP code").max(200) }),
  z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
]);

/** Rough US bounds, Alaska and Hawaii included (TierUp is US only for now, decision 8). */
const inUS = (p: Point) => p.lat >= 18 && p.lat <= 72 && p.lng >= -180 && p.lng <= -65;

/**
 * Only libraries open to the public, with staff around (the in-person safety rule). Google's "library" type also
 * covers campus, school, law, medical and private libraries, and Little Free Library boxes: those are left out.
 */
const NOT_PUBLIC =
  /\b(universit(y|ies)|college|school|elementary|academy|campus|law|legal|medical|medicine|health sciences|hospital|seminary|institute|private|little free library|archives?|museum|corporate|members only|church)\b/i;
const NOT_PUBLIC_TYPES = new Set(["university", "school", "primary_school", "secondary_school", "school_district"]);

export function isPublicLibrary(p: Pick<FoundLibrary, "name" | "types" | "businessStatus">): boolean {
  if (p.businessStatus && p.businessStatus !== "OPERATIONAL") return false;
  if (p.types.some((t) => NOT_PUBLIC_TYPES.has(t))) return false;
  return !NOT_PUBLIC.test(p.name);
}

export async function librariesNear(userId: string, raw: z.input<typeof nearbyQuery>, now = new Date()): Promise<NearbyResult> {
  const query = nearbyQuery.parse(raw);
  const { ok } = await consume(`places:${userId}`, SEARCH_LIMIT, HOUR, now);
  if (!ok) throw new UserError("That's a lot of searches. Try again in a little while.");

  const places = await getPlacesProvider();
  let center: Point | null;
  try {
    center = "text" in query ? await places.geocode(query.text) : { lat: query.lat, lng: query.lng };
  } catch (err) {
    if (err instanceof PlacesUnavailableError) return { status: "unavailable" };
    throw err;
  }
  if (!center || !inUS(center)) return { status: "not_found" };

  // Google's libraries around the point. If that fails, the libraries already on file still show.
  try {
    const found = await places.nearbyLibraries(center, RADIUS_MILES * METERS_PER_MILE);
    for (const lib of found.filter(isPublicLibrary)) await saveFound(lib);
  } catch (err) {
    if (!(err instanceof PlacesUnavailableError)) throw err;
    console.error("Library search: Google Places unavailable; showing saved libraries only");
  }

  const box = boundingBox(center, RADIUS_MILES);
  const rows = await db.publicPlace.findMany({
    where: { active: true, lat: { gte: box.minLat, lte: box.maxLat }, lng: { gte: box.minLng, lte: box.maxLng } },
    select: { id: true, name: true, city: true, state: true, lat: true, lng: true },
  });
  const libraries = rows
    .map((r) => ({ id: r.id, name: r.name, city: r.city, state: r.state, miles: milesBetween(center, { lat: r.lat!, lng: r.lng! }) }))
    .filter((r) => r.miles <= RADIUS_MILES)
    .sort((a, b) => a.miles - b.miles || a.name.localeCompare(b.name))
    .slice(0, 30)
    .map((r) => ({ ...r, miles: Math.round(r.miles * 10) / 10 }));
  return { status: "found", libraries };
}

/**
 * Saves a library from Google as a PublicPlace, or links it to the one already on file: the same place id, the same
 * name and city, or a library within 0.1 mile. A library TierUp turned off stays off.
 */
async function saveFound(lib: FoundLibrary) {
  // US states and DC only (the UsState list); territories wait until TierUp covers them.
  if (!(lib.state in UsState)) return;
  if (await db.publicPlace.findUnique({ where: { googlePlaceId: lib.googlePlaceId }, select: { id: true } })) return;
  const box = boundingBox(lib, SAME_PLACE_MILES);
  const near = await db.publicPlace.findMany({
    where: { googlePlaceId: null, lat: { gte: box.minLat, lte: box.maxLat }, lng: { gte: box.minLng, lte: box.maxLng } },
    select: { id: true, lat: true, lng: true },
  });
  const sameSpot = near.find((p) => milesBetween(lib, { lat: p.lat!, lng: p.lng! }) <= SAME_PLACE_MILES);
  const sameName = sameSpot ? null : await db.publicPlace.findUnique({ where: { name_city: { name: lib.name, city: lib.city } }, select: { id: true, googlePlaceId: true } });
  const existing = sameSpot ?? (sameName && !sameName.googlePlaceId ? sameName : null);
  try {
    if (existing) {
      await db.publicPlace.update({ where: { id: existing.id }, data: { googlePlaceId: lib.googlePlaceId } });
    } else if (!sameName) {
      await db.publicPlace.create({
        data: {
          name: lib.name,
          kind: "library",
          address: lib.address,
          city: lib.city,
          state: lib.state as UsState,
          zip: lib.zip,
          lat: lib.lat,
          lng: lib.lng,
          googlePlaceId: lib.googlePlaceId,
          source: "google",
        },
      });
    }
  } catch (err) {
    // Two searches saving the same library at once: the other one won, which is fine.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
  }
}
