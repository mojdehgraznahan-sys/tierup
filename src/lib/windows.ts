import { conflicts, type Busy } from "./slots";
import { zonedDate, zonedToUtc } from "./time";

// Independent-path availability: weekly windows by the clock, each in its owner's time zone.
// Overlap is worked out on real UTC instants, so a tutor in Denver and a learner in Miami line up
// correctly, including across daylight-saving changes.

/** weekday 0 = Sunday … 6 = Saturday; minutes after local midnight, end exclusive. */
export type Window = { weekday: number; startMinute: number; endMinute: number };
export type Interval = { start: number; end: number };

export const STEP_MIN = 30;
export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
/** Monday-first, as shown in the editor. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

/** US time zones offered in Settings (independent users list a US city and state). */
export const US_TIME_ZONES = [
  { value: "America/New_York", label: "Eastern" },
  { value: "America/Chicago", label: "Central" },
  { value: "America/Denver", label: "Mountain" },
  { value: "America/Phoenix", label: "Arizona" },
  { value: "America/Los_Angeles", label: "Pacific" },
  { value: "America/Anchorage", label: "Alaska" },
  { value: "Pacific/Honolulu", label: "Hawaii" },
] as const;
export const DEFAULT_TZ = "America/New_York";

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Why these windows can't be saved, or null. */
export function windowsProblem(windows: Window[]): string | null {
  for (const w of windows) {
    if (!Number.isInteger(w.weekday) || w.weekday < 0 || w.weekday > 6) return "Pick a day of the week.";
    if (w.startMinute % STEP_MIN || w.endMinute % STEP_MIN) return "Use times on the hour or half hour.";
    if (w.startMinute < 0 || w.endMinute > 1440 || w.endMinute <= w.startMinute) return "Each time range needs to end after it starts.";
  }
  if (windows.length > 60) return "That's too many time ranges.";
  return null;
}

/** Sorted, with overlapping or touching ranges on the same day merged. */
export function normalizeWindows(windows: Window[]): Window[] {
  const sorted = [...windows].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
  const out: Window[] = [];
  for (const w of sorted) {
    const last = out.at(-1);
    if (last && last.weekday === w.weekday && w.startMinute <= last.endMinute) last.endMinute = Math.max(last.endMinute, w.endMinute);
    else out.push({ ...w });
  }
  return out;
}

const WEEKDAYS_MF = [1, 2, 3, 4, 5];
/** Starting windows from the coarse times picked at sign-up. */
const BLOCK_WINDOWS: Record<string, { days: number[]; start: number; end: number }> = {
  before_school: { days: WEEKDAYS_MF, start: 7 * 60, end: 8 * 60 },
  lunch: { days: WEEKDAYS_MF, start: 12 * 60, end: 13 * 60 },
  after_school: { days: WEEKDAYS_MF, start: 15 * 60, end: 18 * 60 },
  evening: { days: WEEKDAYS_MF, start: 18 * 60, end: 21 * 60 },
  weekend: { days: [6, 0], start: 10 * 60, end: 18 * 60 },
};

export function windowsFromBlocks(blocks: string[]): Window[] {
  return normalizeWindows(
    blocks.flatMap((b) => {
      const def = BLOCK_WINDOWS[b];
      return def ? def.days.map((weekday) => ({ weekday, startMinute: def.start, endMinute: def.end })) : [];
    }),
  );
}

/** Concrete UTC intervals for weekly windows in `tz`, clipped to [from, to). */
export function windowIntervals(windows: Window[], tz: string, from: Date, to: Date): Interval[] {
  const out: Interval[] = [];
  // Start a day early so a window that began yesterday (local) but runs into `from` is included.
  const first = zonedDate(new Date(from.getTime() - 86400000), tz);
  for (let i = 0; ; i++) {
    const day = new Date(Date.UTC(first.year, first.month - 1, first.day + i));
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
    const dayStart = zonedToUtc(y, m, d, 0, tz).getTime();
    if (dayStart >= to.getTime()) break;
    for (const w of windows) {
      if (w.weekday !== day.getUTCDay()) continue;
      const start = zonedToUtc(y, m, d, w.startMinute, tz).getTime();
      // endMinute 1440 is the next local midnight.
      const end = w.endMinute === 1440 ? zonedToUtc(y, m, d + 1, 0, tz).getTime() : zonedToUtc(y, m, d, w.endMinute, tz).getTime();
      const s = Math.max(start, from.getTime()), e = Math.min(end, to.getTime());
      if (s < e) out.push({ start: s, end: e });
    }
  }
  return mergeIntervals(out);
}

function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = [...list].sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out.at(-1);
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

export function intersect(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const s = Math.max(a[i]!.start, b[j]!.start), e = Math.min(a[i]!.end, b[j]!.end);
    if (s < e) out.push({ start: s, end: e });
    if (a[i]!.end < b[j]!.end) i++;
    else j++;
  }
  return out;
}

export type Person = { windows: Window[]; timeZone: string };

/**
 * Start times (UTC, on the half hour) when both people are free for the whole session and
 * neither has another session: at least `leadMinutes` from now, up to `days` ahead.
 */
export function openStarts(opts: {
  tutor: Person;
  learner: Person;
  durationMin: number;
  now: Date;
  busy?: Busy[];
  days?: number;
  leadMinutes?: number;
}): Date[] {
  const { durationMin, now, busy = [], days = 14, leadMinutes = 120 } = opts;
  const step = STEP_MIN * 60000;
  const from = new Date(Math.ceil((now.getTime() + leadMinutes * 60000) / step) * step);
  const to = new Date(now.getTime() + days * 86400000);
  const both = intersect(
    windowIntervals(opts.tutor.windows, opts.tutor.timeZone, from, to),
    windowIntervals(opts.learner.windows, opts.learner.timeZone, from, to),
  );
  const out: Date[] = [];
  for (const iv of both) {
    for (let t = Math.ceil(iv.start / step) * step; t + durationMin * 60000 <= iv.end; t += step) {
      const start = new Date(t);
      if (!conflicts(start, durationMin, busy)) out.push(start);
    }
  }
  return out;
}

/** "Tue 7:00 pm" in the viewer's time zone (browse cards: "Next: Tue 7:00 · Google Meet"). */
export function startLabel(instant: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" }).format(instant).replace(",", "");
}

/** "6:00–9:00 pm" style label for a window. */
export function windowLabel(w: Pick<Window, "startMinute" | "endMinute">): string {
  const fmt = (min: number) => {
    const h = Math.floor((min % 1440) / 60), mm = min % 60;
    return { text: `${((h + 11) % 12) + 1}:${String(mm).padStart(2, "0")}`, pm: h >= 12 };
  };
  const a = fmt(w.startMinute), b = fmt(w.endMinute);
  return a.pm === b.pm ? `${a.text}–${b.text} ${b.pm ? "pm" : "am"}` : `${a.text} ${a.pm ? "pm" : "am"}–${b.text} ${b.pm ? "pm" : "am"}`;
}
