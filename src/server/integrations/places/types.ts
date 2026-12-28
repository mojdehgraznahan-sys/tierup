import type { Point } from "@/lib/geo";

/** A library from a nearby search, before it's saved as a PublicPlace. */
export type FoundLibrary = {
  googlePlaceId: string;
  name: string;
  /** Street line, e.g. "10304 Lynnhaven Place". */
  address: string;
  city: string;
  /** Two-letter US state. */
  state: string;
  zip: string;
  lat: number;
  lng: number;
  /** Google's place types, e.g. ["library", "point_of_interest"]. */
  types: string[];
  /** "OPERATIONAL", "CLOSED_TEMPORARILY", "CLOSED_PERMANENTLY", or null when Google doesn't say. */
  businessStatus: string | null;
};

/**
 * Finds a point for what a person typed, and the libraries near a point (PLAN-nearby-libraries.md). US only.
 * The typed text is never stored or logged by TierUp.
 */
export interface PlacesProvider {
  /** The point for an address or ZIP code in the US, or null when it can't be found. */
  geocode(text: string): Promise<Point | null>;
  /** Libraries within `radiusMeters` of the point (at most 20, nearest first). */
  nearbyLibraries(center: Point, radiusMeters: number): Promise<FoundLibrary[]>;
}

/** Google couldn't be reached, or refused the request (not "nothing found"). */
export class PlacesUnavailableError extends Error {}
