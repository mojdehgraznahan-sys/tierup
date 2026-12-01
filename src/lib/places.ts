/** "Directions" for a library: a Google Maps search for its name and full address (no API key needed). */
export function directionsUrl(place: { name: string; address: string; city: string; state: string; zip: string }) {
  const query = `${place.name}, ${place.address}, ${place.city}, ${place.state} ${place.zip}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
