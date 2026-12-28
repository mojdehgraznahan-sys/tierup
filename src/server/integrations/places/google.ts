import "server-only";
import type { Point } from "@/lib/geo";
import { PlacesUnavailableError, type FoundLibrary, type PlacesProvider } from "./types";

// Google Geocoding API (address → point, US only) and Places API (New) Nearby Search (type "library").
// The key is GOOGLE_MAPS_API_KEY, restricted in Google Cloud to these two APIs.

const TIMEOUT_MS = 8000;

type Component = { longText?: string; shortText?: string; types?: string[] };
type Place = {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  addressComponents?: Component[];
  businessStatus?: string;
  types?: string[];
};

export class GooglePlacesProvider implements PlacesProvider {
  constructor(private key = process.env.GOOGLE_MAPS_API_KEY ?? "") {
    if (!this.key) throw new Error("GOOGLE_MAPS_API_KEY is missing");
  }

  async geocode(text: string): Promise<Point | null> {
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("address", text);
    url.searchParams.set("components", "country:US");
    url.searchParams.set("key", this.key);
    const res = await fetchWithTimeout(url, { method: "GET" });
    const body = (await res.json()) as { status: string; results?: { geometry: { location: Point } }[] };
    if (body.status === "ZERO_RESULTS") return null;
    if (body.status !== "OK" || !body.results?.length) throw new PlacesUnavailableError(`Geocoding: ${body.status}`);
    return body.results[0]!.geometry.location;
  }

  async nearbyLibraries(center: Point, radiusMeters: number): Promise<FoundLibrary[]> {
    const res = await fetchWithTimeout("https://places.googleapis.com/v1/places:searchNearby", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": this.key,
        "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location,places.addressComponents,places.businessStatus,places.types",
      },
      body: JSON.stringify({
        includedTypes: ["library"],
        maxResultCount: 20,
        rankPreference: "DISTANCE",
        locationRestriction: { circle: { center: { latitude: center.lat, longitude: center.lng }, radius: Math.min(radiusMeters, 50000) } },
      }),
    });
    if (!res.ok) throw new PlacesUnavailableError(`Places: HTTP ${res.status}`);
    const body = (await res.json()) as { places?: Place[] };
    return (body.places ?? []).map(toFound).filter((p): p is FoundLibrary => !!p);
  }
}

/** A Places result as a library, or null when it's missing what TierUp needs (a US address and a location). */
export function toFound(p: Place): FoundLibrary | null {
  const part = (type: string, short = false) => {
    const c = p.addressComponents?.find((x) => x.types?.includes(type));
    return (short ? c?.shortText : c?.longText) ?? "";
  };
  const country = part("country", true);
  const state = part("administrative_area_level_1", true);
  const name = p.displayName?.text?.trim();
  if (!name || !p.location || country !== "US" || !/^[A-Z]{2}$/.test(state)) return null;
  const street = [part("street_number"), part("route")].filter(Boolean).join(" ") || p.formattedAddress?.split(",")[0]?.trim() || "";
  return {
    googlePlaceId: p.id,
    name,
    address: street,
    city: part("locality") || part("sublocality") || part("postal_town") || part("administrative_area_level_2") || "",
    state,
    zip: part("postal_code"),
    lat: p.location.latitude,
    lng: p.location.longitude,
    types: p.types ?? [],
    businessStatus: p.businessStatus ?? null,
  };
}

async function fetchWithTimeout(url: string | URL, init: RequestInit) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch (err) {
    throw new PlacesUnavailableError(`Google request failed: ${(err as Error).name}`);
  }
}
