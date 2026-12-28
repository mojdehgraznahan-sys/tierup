// Distances for "libraries near you" (PLAN-nearby-libraries.md): straight-line ("as the crow flies"), in miles.

export type Point = { lat: number; lng: number };

/** Libraries are offered within this many miles of the address. */
export const RADIUS_MILES = 10;
export const METERS_PER_MILE = 1609.344;
const EARTH_MILES = 3958.8;

const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance between two points (the haversine formula). */
export function milesBetween(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A latitude/longitude box that holds every point within `miles` (for the database query; then exact distances). */
export function boundingBox(p: Point, miles: number) {
  const dLat = miles / 69.0;
  const dLng = miles / (69.172 * Math.max(Math.cos(rad(p.lat)), 0.01));
  return { minLat: p.lat - dLat, maxLat: p.lat + dLat, minLng: p.lng - dLng, maxLng: p.lng + dLng };
}

/** "0.4 mi", "2.3 mi", "12 mi". */
export function milesText(miles: number): string {
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}
