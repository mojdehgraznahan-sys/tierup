import "server-only";
import { FakePlacesProvider } from "./fake";
import type { PlacesProvider } from "./types";

export type { FoundLibrary, PlacesProvider } from "./types";
export { PlacesUnavailableError } from "./types";

let provider: PlacesProvider | null = null;

/** PLACES_PROVIDER=google uses Google's Geocoding and Places APIs; anything else uses the fake (dev/tests). */
export async function getPlacesProvider(): Promise<PlacesProvider> {
  if (provider) return provider;
  if (process.env.PLACES_PROVIDER === "google") {
    const { GooglePlacesProvider } = await import("./google");
    provider = new GooglePlacesProvider();
  } else {
    if (process.env.NODE_ENV === "production" && !process.env.VITEST) {
      console.warn("PLACES_PROVIDER isn't \"google\": the library search only knows Fairfax ZIP codes and towns. Set PLACES_PROVIDER=google and GOOGLE_MAPS_API_KEY.");
    }
    provider = new FakePlacesProvider();
  }
  return provider;
}

/** Tests swap in their own provider. */
export function setPlacesProvider(p: PlacesProvider | null) {
  provider = p;
}
