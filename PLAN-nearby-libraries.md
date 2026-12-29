# PLAN: pick libraries near an address (2026-12-27)

**The request:** in onboarding step 6 (Where & when), a tutor who meets in person types an address, and TierUp
lists the libraries within 10 miles to choose from. Today the step shows every active library as a button, with
no sense of distance.

## 0. How it works today
- **The list:** `src/app/onboarding/page.tsx` loads every active `PublicPlace`. `wizard.tsx` (step 6, "In person ·
  public libraries") shows them all as toggle buttons.
- **Saving:** `completeOnboarding()` checks that the chosen libraries exist and are active, then writes
  `TutorPlace` rows. Learners use the same step and table ("Pick libraries near you").
- **What we have:** every library already has `lat` / `lng` (`prisma/seed/libraries.ts`). Nothing geocodes
  addresses yet.
- **Not changing:** booking already lists only the tutor's own libraries, so nothing changes there.
- **The 20 libraries are all in Fairfax County today.** The search itself must not be tied to Fairfax: any
  US address or ZIP code is accepted, because TierUp will grow beyond Fairfax (decided 2026-12-27). Where there
  are no libraries yet, the tutor gets an honest "none nearby yet", not an error. See §3a for how the library
  list grows.

## 1. What the tutor sees (step 6, when "In person" or "Both" is chosen)
1. **"Where are you starting from?"** A text box ("Street address, or a ZIP code") and a **"Find libraries"**
   button. Optionally, also **"Use my location"** (Q3).
2. **The libraries within 10 miles, nearest first**, as the same toggle buttons, each with its distance and city
   ("Oakton Library · 2.3 mi · Oakton").
3. **When none are within 10 miles:** "No TierUp libraries within 10 miles of there yet. Try another address,
   or choose Online for now." Nothing in the copy names Fairfax. (Q4: whether to also offer the nearest few.)
4. **When the address can't be found:** "We couldn't find that address. Try a ZIP code."
5. **A fallback:** a small **"Show all libraries"** link, so a geocoding outage never blocks sign-up.
6. **A note under the box:** "We only use this to find nearby libraries. It isn't saved or shown to anyone."

## 2. Privacy (minors type their home address here)
- **Never stored:** the address goes from the browser to TierUp's server, then to the geocoding service, and is
  never written to the database or the logs. Only the chosen libraries are saved, as today.
- **Distances are straight-line ("as the crow flies"),** computed on the server from the coordinates. Driving
  distance would mean more calls to an outside service with the address, for little gain.
- **A rate limit on lookups** (for example 20 an hour per account), using the existing `RateLimit` table.

## 3. Finding the coordinates (Q1)
A small provider interface, like Meet and payments: `src/server/integrations/geocoder/`, with
`geocode(text) → { lat, lng } | null`. There are three ways to fill it:

| Option | Pros | Cons |
|---|---|---|
| **A. Google Geocoding API** *(recommended)* | Understands anything: full or partial addresses, "Oakton VA", ZIP codes, place names. TierUp already runs on Google Cloud. | Needs an API key with billing on (Google's free monthly allowance should cover onboarding volume). The address goes to Google. |
| **B. US Census Geocoder** | Free, no key, a US government service. | Strict: needs a full street address, so no ZIP-only or "Oakton, VA". It can be slow or down. |
| **C. ZIP code only, looked up locally** | Nothing leaves TierUp: a public-domain Census table of ZIP-code centers is stored in the database. No key, no outside call. | Only a ZIP code, not an address, and less precise (a ZIP center can be a few miles off). |

All three cover the whole US, so none of them ties the search to Fairfax. A and B accept a US address
anywhere; C accepts any US ZIP code.

There's also a **fake provider** for tests and local development, so nothing calls Google during tests.

## 3a. Where the libraries come from, as TierUp grows (Q7)
The search works for any address, but it can only offer libraries TierUp knows about. There are two ways to
grow the list:

| Option | How | Pros | Cons |
|---|---|---|---|
| **A. A curated list** *(recommended)* | `PublicPlace` stays TierUp's own list. Each new area is added as a batch, like `prisma/seed/libraries.ts` (a seed file per county), or later from an admin page. | Every place is a real public library with staff around (the safety rule). It works with the booking, directions and check-in code as it is. | Someone has to add each new area before tutors there can meet in person. Until then they see "none nearby yet" and can tutor online. |
| **B. Live search** | Ask Google Places for libraries near the address and save each one the tutor picks as a `PublicPlace`. | Works anywhere on day one. | Google's "library" type also covers university, school, law and private libraries, and some places that aren't open to the public. That breaks the "public, with staff around" rule unless someone reviews them. It also needs the Places API, with more cost and more calls carrying the address. |

**Either way, the search scales:**
- **A database query, not a loop:** a latitude/longitude box first, then exact distances, with an index on
  `(lat, lng)`. It stays fast with thousands of libraries.
- **Nothing Fairfax-specific in the code:** no county check, no hard-coded state; `state` stays per library.
- **Copy says "libraries", not "Fairfax County libraries".** That includes the onboarding note, the Privacy
  draft and the For schools wording where it mentions libraries.

## 4. The code
- `src/lib/geo.ts`: `milesBetween(a, b)` (the haversine formula) and `RADIUS_MILES = 10`.
- `src/server/integrations/geocoder/`: `google.ts` (or the chosen option), `fake.ts`, and `index.ts`, which picks
  one from `GEOCODER` / `GOOGLE_GEOCODING_API_KEY`. `env.ts` refuses the fake one in production, like
  `MEET_PROVIDER`.
- `src/server/services/places.ts`: `librariesNear(text)` geocodes, then queries the active libraries in a
  lat/lng box around the point and keeps those within 10 miles, sorted by distance, as `{ id, name, city,
  state, miles }`. It returns `{ found: false }` when the address can't be found, and `{ found: true,
  libraries: [] }` when there are none nearby yet. It also handles the rate limit.
- **Migration:** an index on `PublicPlace (lat, lng)`.
- **A server action** `findLibrariesAction(text)` for the wizard (signed in, onboarding).
- `wizard.tsx`, step 6: the address box, the nearby list, the fallback link and the messages. Libraries already
  chosen stay chosen if a new search doesn't list them (shown under "Your picks").
- `completeOnboarding()`: unchanged. It still checks that each library exists and is active. It doesn't
  re-check the 10 miles, since the address isn't kept and "Show all" is allowed.
- **Learners:** the same box on their step 6 (Q2).
- **Settings:** today there's no way to change libraries after sign-up. This is a known leftover. The same
  picker could go in a new Settings › "Where & when" section (Q5).

## 5. Tests
- **Unit:** `milesBetween` (known distances between libraries), and the 10-mile cut-off and ordering.
- **Integration, with the fake geocoder:**
  - an Oakton address returns Oakton first, and nothing over 10 miles;
  - an address that can't be found;
  - an address in another state is found, and returns none (or that area's libraries, once there are any);
  - inactive libraries (Kingstowne) are never listed;
  - the rate limit;
  - the address is never saved (no column holds it, and the user row is unchanged).
- **End to end (fake geocoder):** a tutor types an address, picks two nearby libraries and finishes onboarding;
  the libraries are saved. Also the "Show all libraries" fallback, and the page at 375px with axe.

## 6. Questions for you
1. **Geocoding:** A (Google, recommended), B (Census, free and strict) or C (ZIP code only, nothing leaves
   TierUp)?
2. **Learners too?** Learners pick "libraries near you" on the same step. Give them the same address search?
   Recommended: yes.
3. **"Use my location"** (the browser's location, with permission) as well as typing? Recommended: yes. It's
   easy, and nothing is typed or sent to a geocoder.
4. **None within 10 miles:** show only the message, or also "The nearest are …" with the 3 closest and their
   distances? Recommended: only the message. Outside Fairfax, the "nearest" could be hundreds of miles away,
   which isn't useful.
5. **Settings › Where & when:** build it now with the same picker, so tutors can change libraries later?
   Recommended: yes.
6. **The 10 miles:** straight-line distance is fine? Recommended: yes.
7. **Growing beyond Fairfax** (§3a): a curated list added area by area (recommended), or a live search of Google
   Places (works anywhere, but not every result is a public library with staff)?
8. **US only for now?** Libraries already store a US state, and A–C all cover the US. Recommended: yes, US only.

## 7. Decisions (answered 2026-12-27)
1. **Geocoding: Google** (the Geocoding API, US only).
2. **Learners too:** yes, the same search on their step 6.
3. **"Use my location":** yes.
4. **None within 10 miles:** just the message.
5. **Settings › Where & when:** yes, build it now.
6. **Straight-line 10 miles:** yes.
7. **Libraries: a live Google search** (Places API, type "library") instead of a curated list. Every library a
   search finds is saved as a `PublicPlace` (with its Google place id), so booking, directions and check-in
   work unchanged. Curated rows (the FCPL list) stay, and a Google result that matches one by place id or by
   name and city links to it instead of adding a copy. An inactive row (Kingstowne) stays hidden.
   - **The safety rule ("public, with staff around")** is kept by filtering. A result is kept only if Google says
     it's operating, and dropped if its name or types point to a university, college, school, law, medical or
     private library, or a Little Free Library. Trust & Safety can turn any place off (`active = false`).
   - **"Show all libraries" is dropped.** With a nationwide list, "all" means nothing. If Google can't be
     reached, the step says so and suggests Online.
8. **US only:** yes.

## 8. Progress
- 2026-12-27: **Built (not committed).**
  - **Schema:** migration `20261227200000_nearby_libraries`:
    - `PublicPlace.googlePlaceId` (unique) and `source` (`curated` / `google`);
    - an index on `(lat, lng)`;
    - `UsState` now lists all 50 states and DC. It had only DC, MD and VA, so any library elsewhere couldn't
      be saved.
  - **The lookup:** `src/lib/geo.ts` holds the distances. `src/server/integrations/places/` has `google.ts`
    (the Geocoding API, US only, and Places API (New) Nearby Search, type "library") and `fake.ts`, which knows
    the FCPL ZIP codes and towns, Austin and Portland, and "lat, lng".
  - **The service:** `src/server/services/places.ts`, `librariesNear()`:
    - geocodes, then filters out libraries that aren't public;
    - saves results, linking to a row on file by place id, by name and city, or within 0.1 mi;
    - keeps a turned-off row off;
    - runs the box query, then exact distances within 10 miles, nearest first;
    - allows 30 searches an hour per person;
    - never stores or logs the address.
  - **UI:** the shared picker `src/components/places/library-picker.tsx` (address or ZIP, "Use my location",
    distances, "Your picks"). It's used in onboarding step 6, for tutors and learners, and in the new
    Settings › "Independent sessions: where we meet" (`where-we-meet.tsx` / `src/server/services/where-we-meet.ts`).
    Onboarding no longer loads every library.
  - **Found in testing:** the site's `Permissions-Policy` had `geolocation=()`, which blocked "Use my location"
    for everyone. It's now `geolocation=(self)`.
  - **Production:** set `PLACES_PROVIDER=google` and `GOOGLE_MAPS_API_KEY` (DEPLOY.md §13). Without them the
    search only knows Fairfax ZIP codes, and a warning is logged. It isn't a start-up failure, so a deploy can't
    break on it.
  - **Tests:**
    - `tests/unit/places.test.ts` (distances, and reading Google's answers with `fetch` mocked);
    - `tests/integration/places.test.ts` (search, filtering, links, inactive rows, the rate limit, the address
      never stored, and Settings);
    - `tests/e2e/nearby-libraries.spec.ts` (ZIP search, "none nearby", "not found", saving, "Use my location",
      axe at 375px);
    - the onboarding helper now searches by ZIP.
  - **Checks:** tsc and eslint clean; 507 vitest tests pass. Playwright: all pass except the weekend-only
    "school: keyboard-only booking".
  - **Not tested by machine:** the real Google APIs. They need the key; try one search after setting it.

## 9. Change (2026-12-27): ZIP code only, no Google
The user has no Google API key and wants **a ZIP code only**. Proposed replacement, with no outside calls at all:

| Need | Replacement | What it is |
|---|---|---|
| ZIP code → a point | **Census Gazetteer, ZCTA file** | A public-domain Census Bureau file: every US ZIP code area (about 33,000) with a center latitude and longitude (`INTPTLAT` / `INTPTLONG`), for the 50 states, DC and Puerto Rico. Loaded once into a new `ZipCode` table. |
| Public libraries near the point | **IMLS Public Libraries Survey, outlet file** | A public-domain federal survey of every US public library outlet (central libraries, branches and bookmobiles, about 17,000), with addresses and coordinates. Only public libraries, so the "public, with staff around" rule holds without filtering. Bookmobiles are left out. Loaded into `PublicPlace` (source `imls`). |

**How it works:**
- The tutor types a ZIP code. TierUp looks up its center in `ZipCode`, then lists the active libraries within 10
  miles (the same box query and distances as now).
- Nothing leaves TierUp. There's no key, no cost and no rate-limited outside service. A ZIP code is less precise
  than an address (the center can be a few miles from home), which is fine for "libraries near me".
- **Loading:** `npm run db:seed:places` reads the two downloaded files (paths given on the command line) and
  adds or updates rows. It's safe to re-run each year when IMLS publishes a new survey. Existing FCPL rows are
  matched by name and city (or within 0.1 mi) and kept, so TierUp's own choices, like Kingstowne being
  turned off, stand.
- **Removed:** the Google provider, `PLACES_PROVIDER`, `GOOGLE_MAPS_API_KEY`, and the live search. The address box
  becomes a 5-digit ZIP field.

**Alternative:** OpenStreetMap's Overpass API: free and no key, but it's a live outside service with usage
limits. Its "library" tag also covers school and university libraries, so it would need the name filter again.
Not recommended.

**Questions:**
1. Census ZIP file + IMLS library file (recommended), or OpenStreetMap?
2. **"Use my location":** remove it, since you said ZIP only? It still works without Google (the browser gives a
   point and the library search runs locally). Recommended: remove it, for a single simple input.
3. Load **every US state** now (about 17,000 libraries; the table stays small), or only the states TierUp is
   in? Recommended: every state, since the search is nationwide.

**Decisions (2026-12-29, "build the zip code only library search"):** the recommended answers. 1: Census ZCTA +
IMLS. 2: "Use my location" removed. 3: every state (and DC).

**Built (2026-12-29):**
- Data: `scripts/places-data.ts` (`npm run places:data -- <zcta.txt> <outlet.csv>`) writes
  `src/server/data/zip-centers.json` (2025 Gazetteer, 33,791 ZIP codes) and `us-libraries.json` (IMLS FY 2024,
  16,583 libraries: central and branch only; bookmobiles, books-by-mail, closed and temporarily closed outlets,
  territories, and service outlets like "Access Services" or law and local-history collections left out). Names are
  title-cased.
- Shipped with the app instead of loaded into the database: `src/server/library-data.ts` reads them on first use.
  Libraries are saved as `PublicPlace` (source `imls`, `sourceId` = IMLS outlet id) the first time a search finds
  them (`createMany … skipDuplicates`), so a row TierUp turned off stays off and no production load is needed.
- Fairfax County (IMLS system `VA0026`) is skipped: TierUp's curated list is the source there (the survey has old
  addresses for Patrick Henry and the closed Kingstowne site).
- Migration `20261229200000_zip_library_search`: `googlePlaceId` renamed `sourceId`.
- Removed: the Google provider and fake (`src/server/integrations/places/`), `PLACES_PROVIDER`,
  `GOOGLE_MAPS_API_KEY`, the "unavailable" state, "Use my location" (Permissions-Policy back to `geolocation=()`).
- UI: "Your ZIP code", digits only, 5 at most; "Find libraries" is off until there are 5 digits.
- Tests: `tests/unit/places.test.ts`, `tests/integration/places.test.ts`, `tests/e2e/nearby-libraries.spec.ts`.
