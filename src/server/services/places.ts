import "server-only";
import { UsState } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { consume } from "@/server/rate-limit";
import { surveyLibrariesNear, zipCenter } from "@/server/library-data";
import { boundingBox, milesBetween, RADIUS_MILES } from "@/lib/geo";

// Libraries near a ZIP code (PLAN-nearby-libraries.md §9). Any US ZIP code: the Census file gives its center, the
// IMLS survey the public libraries around it, and each one is saved as a PublicPlace the first time it's found, so
// booking, directions and check-in work as they do for the curated FCPL list. The ZIP code is never stored.

export type NearbyLibrary = { id: string; name: string; city: string; state: string; miles: number };

export type NearbyResult = { status: "found"; libraries: NearbyLibrary[] } | { status: "not_found" };

/** Searches per person per hour. */
export const SEARCH_LIMIT = 30;
const HOUR = 3600000;
/** At most this many libraries are offered, nearest first. */
const MAX_SHOWN = 30;

export const nearbyQuery = z.object({ zip: z.string().trim().regex(/^\d{5}$/, "Type a 5-digit ZIP code") });

export async function librariesNear(userId: string, raw: z.input<typeof nearbyQuery>, now = new Date()): Promise<NearbyResult> {
  const { zip } = nearbyQuery.parse(raw);
  const { ok } = await consume(`places:${userId}`, SEARCH_LIMIT, HOUR, now);
  if (!ok) throw new UserError("That's a lot of searches. Try again in a little while.");

  const center = await zipCenter(zip);
  if (!center) return { status: "not_found" };

  // Save the survey's libraries around the ZIP code that aren't on file yet. A library already on file keeps its
  // row, so one TierUp turned off stays off; one with the same name in the same city is the same library.
  const found = (await surveyLibrariesNear(center, RADIUS_MILES)).filter((l) => l.state in UsState);
  if (found.length) {
    await db.publicPlace.createMany({
      data: found.map((l) => ({ name: l.name, kind: "library", address: l.address, city: l.city, state: l.state as UsState, zip: l.zip, lat: l.lat, lng: l.lng, sourceId: l.sourceId, source: "imls" })),
      skipDuplicates: true,
    });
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
    .slice(0, MAX_SHOWN)
    .map((r) => ({ ...r, miles: Math.round(r.miles * 10) / 10 }));
  return { status: "found", libraries };
}
