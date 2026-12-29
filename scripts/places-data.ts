// Builds the data behind the ZIP code library search (PLAN-nearby-libraries.md §9) from two public-domain files:
//   1. Census Gazetteer ZCTA file: every US ZIP code area with its center point.
//      https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html  (…_Gaz_zcta_national.txt)
//   2. IMLS Public Libraries Survey, outlet file: every US public library building with its location.
//      https://www.imls.gov/research-evaluation/data-collection/public-libraries-survey  (CSV zip → pls_fy…_outlet_pud…i.csv)
//
//   npm run places:data -- <zcta.txt> <outlet.csv>
//
// Writes src/server/data/zip-centers.json and src/server/data/us-libraries.json. Re-run when IMLS publishes a new
// survey (about once a year) and commit the two files.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [zctaPath, outletPath] = process.argv.slice(2);
if (!zctaPath || !outletPath) {
  console.error("Usage: npm run places:data -- <zcta.txt> <outlet.csv>");
  process.exit(1);
}
const OUT = join(process.cwd(), "src", "server", "data");

/** The 50 states and DC (the UsState list); territories wait until TierUp covers them. */
const STATES = new Set(
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "),
);
const round = (n: number) => Math.round(n * 1e5) / 1e5;

// 1. ZIP code → center.
const zips: Record<string, [number, number]> = {};
const zLines = readFileSync(zctaPath, "utf8").trim().split(/\r?\n/);
const zHead = zLines[0]!.split("|").map((h) => h.trim());
const zi = (name: string) => zHead.indexOf(name);
for (const line of zLines.slice(1)) {
  const c = line.split("|").map((x) => x.trim());
  const lat = Number(c[zi("INTPTLAT")]);
  const lng = Number(c[zi("INTPTLONG")]);
  if (/^\d{5}$/.test(c[zi("GEOID")]!) && Number.isFinite(lat) && Number.isFinite(lng)) zips[c[zi("GEOID")]!] = [round(lat), round(lng)];
}

// 2. Public libraries: central libraries and branches that are open (bookmobiles and books-by-mail left out).
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") endField();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else field += ch;
  }
  if (field || row.length) endRow();
  return rows;
}

/** "OAKTON COMMUNITY LIBRARY" → "Oakton Community Library"; "MCLEAN" → "McLean"; "ST. JOHN'S" → "St. John's". */
function titleCase(s: string): string {
  const small = new Set(["of", "and", "the", "at", "in", "on", "for", "de", "la"]);
  return s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((w, i) => {
      if (i > 0 && small.has(w)) return w;
      if (/^(n|s|e|w|ne|nw|se|sw)$/.test(w)) return w.toUpperCase();
      if (/^(ii|iii|iv)$/.test(w)) return w.toUpperCase();
      return w
        .replace(/(^|[-/(.'])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase())
        .replace(/'([A-Z])\b/g, (_, c: string) => `'${c.toLowerCase()}`)
        .replace(/^Mc([a-z])/, (_, c: string) => `Mc${c.toUpperCase()}`);
    })
    .join(" ");
}

const rows = parseCsv(new TextDecoder("windows-1252").decode(readFileSync(outletPath)));
const head = rows[0]!;
const col = (name: string) => {
  const i = head.indexOf(name);
  if (i < 0) throw new Error(`The outlet file has no ${name} column`);
  return i;
};
const [ST, KEY, NAME, ADDR, CITY, ZIP, TYPE, STRU, LAT, LNG] = ["STABR", "FSCSKEY", "LIBNAME", "ADDRESS", "CITY", "ZIP", "C_OUT_TY", "STATSTRU", "LATITUDE", "LONGITUD"].map(col) as number[];
const SEQ = col("FSCS_SEQ");

/** [id, name, street, city, state, zip, lat, lng] */
type Row = [string, string, string, string, string, string, number, number];
const libraries: Row[] = [];
/** Outlets that aren't a library to sit and study in: services, offices, and closed-stack collections. */
const NOT_A_PLACE_TO_MEET =
  /\b(bookmobile|law library|talking books?|braille|access services|special collections?|local ?history|history cent(er|re)|archives?|administration|administrative|headquarters office|processing|technical services|outreach services|books by mail|museum|(cooperative|regional|svcs|services) office)\b/i;
const skipped: Record<string, number> = {};
const skip = (why: string) => (skipped[why] = (skipped[why] ?? 0) + 1);
for (const r of rows.slice(1)) {
  if (r.length < head.length) continue;
  const state = r[ST]!;
  if (!STATES.has(state)) {
    skip("not a state");
    continue;
  }
  if (!["CE", "BR"].includes(r[TYPE]!)) {
    skip("bookmobile or books-by-mail");
    continue;
  }
  if (NOT_A_PLACE_TO_MEET.test(r[NAME]!)) {
    skip("not a place to meet");
    continue;
  }
  // 03 closed, 23 temporarily closed.
  if (["03", "23"].includes(r[STRU]!)) {
    skip("closed");
    continue;
  }
  const lat = Number(r[LAT]);
  const lng = Number(r[LNG]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0) {
    skip("no location");
    continue;
  }
  libraries.push([`${r[KEY]}-${r[SEQ]}`, titleCase(r[NAME]!), titleCase(r[ADDR]!), titleCase(r[CITY]!), state, r[ZIP]!.padStart(5, "0"), round(lat), round(lng)]);
}
libraries.sort((a, b) => a[0].localeCompare(b[0]));

writeFileSync(join(OUT, "zip-centers.json"), JSON.stringify(zips));
writeFileSync(join(OUT, "us-libraries.json"), JSON.stringify(libraries));
console.log(`ZIP codes: ${Object.keys(zips).length}. Libraries: ${libraries.length}. Left out:`, skipped);
