import { describe, expect, it } from "vitest";
import {
  intersect,
  normalizeWindows,
  openStarts,
  startLabel,
  windowIntervals,
  windowLabel,
  windowsFromBlocks,
  windowsProblem,
  type Window,
} from "@/lib/windows";

const iso = (ms: number) => new Date(ms).toISOString();
const TUE = 2;

describe("weekly windows", () => {
  it("merges overlapping and touching ranges on the same day", () => {
    expect(
      normalizeWindows([
        { weekday: TUE, startMinute: 1140, endMinute: 1260 },
        { weekday: TUE, startMinute: 1080, endMinute: 1140 },
        { weekday: 1, startMinute: 600, endMinute: 660 },
      ]),
    ).toEqual([
      { weekday: 1, startMinute: 600, endMinute: 660 },
      { weekday: TUE, startMinute: 1080, endMinute: 1260 },
    ]);
  });

  it("validates steps, order and range", () => {
    expect(windowsProblem([{ weekday: 1, startMinute: 600, endMinute: 660 }])).toBeNull();
    expect(windowsProblem([{ weekday: 1, startMinute: 610, endMinute: 660 }])).toBe("Use times on the hour or half hour.");
    expect(windowsProblem([{ weekday: 1, startMinute: 660, endMinute: 600 }])).toBe("Each time range needs to end after it starts.");
    expect(windowsProblem([{ weekday: 7, startMinute: 600, endMinute: 660 }])).toBe("Pick a day of the week.");
  });

  it("turns sign-up blocks into windows (evenings + weekends)", () => {
    const w = windowsFromBlocks(["evening", "weekend", "after_school"]);
    // Afternoons and evenings merge into 3–9 pm on weekdays.
    expect(w.filter((x) => x.weekday === 1)).toEqual([{ weekday: 1, startMinute: 900, endMinute: 1260 }]);
    expect(w.filter((x) => x.weekday === 6)).toEqual([{ weekday: 6, startMinute: 600, endMinute: 1080 }]);
    expect(w).toHaveLength(7);
  });

  it("labels ranges", () => {
    expect(windowLabel({ startMinute: 1080, endMinute: 1260 })).toBe("6:00–9:00 pm");
    expect(windowLabel({ startMinute: 600, endMinute: 780 })).toBe("10:00 am–1:00 pm");
  });
});

describe("intervals across time zones", () => {
  it("places a local window at the right UTC instant (EST vs PST)", () => {
    const from = new Date("2026-12-01T00:00:00Z"); // a Tuesday
    const to = new Date("2026-12-02T12:00:00Z");
    const ny = windowIntervals([{ weekday: TUE, startMinute: 1140, endMinute: 1200 }], "America/New_York", from, to);
    expect(ny.map((i) => [iso(i.start), iso(i.end)])).toEqual([["2026-12-02T00:00:00.000Z", "2026-12-02T01:00:00.000Z"]]);
    const la = windowIntervals([{ weekday: TUE, startMinute: 960, endMinute: 1080 }], "America/Los_Angeles", from, to);
    expect(la.map((i) => [iso(i.start), iso(i.end)])).toEqual([["2026-12-02T00:00:00.000Z", "2026-12-02T02:00:00.000Z"]]);
    // 7–8 pm New York overlaps 4–6 pm Los Angeles for one hour.
    expect(intersect(ny, la).map((i) => [iso(i.start), iso(i.end)])).toEqual([["2026-12-02T00:00:00.000Z", "2026-12-02T01:00:00.000Z"]]);
  });

  it("follows daylight saving: the same local time is a different UTC hour in July", () => {
    const july = windowIntervals([{ weekday: TUE, startMinute: 1140, endMinute: 1200 }], "America/New_York", new Date("2026-07-07T00:00:00Z"), new Date("2026-07-08T12:00:00Z"));
    expect(iso(july[0]!.start)).toBe("2026-07-07T23:00:00.000Z");
  });

  it("handles a window that runs to midnight", () => {
    const r = windowIntervals([{ weekday: TUE, startMinute: 1380, endMinute: 1440 }], "America/Chicago", new Date("2026-12-01T00:00:00Z"), new Date("2026-12-03T00:00:00Z"));
    expect(r.map((i) => [iso(i.start), iso(i.end)])).toEqual([["2026-12-02T05:00:00.000Z", "2026-12-02T06:00:00.000Z"]]);
  });
});

describe("open start times", () => {
  const tutor = { windows: [{ weekday: TUE, startMinute: 1080, endMinute: 1260 }] as Window[], timeZone: "America/Denver" }; // 6–9 pm MT
  const learner = { windows: [{ weekday: TUE, startMinute: 1200, endMinute: 1380 }] as Window[], timeZone: "America/New_York" }; // 8–11 pm ET
  const now = new Date("2026-12-01T12:00:00Z"); // Tue morning

  it("offers half-hour starts inside the overlap that fit the whole session", () => {
    // Overlap: 8–11 pm ET = 6–9 pm MT, i.e. 01:00–04:00 UTC Wed.
    const sixty = openStarts({ tutor, learner, durationMin: 60, now, days: 2 });
    expect(sixty.map((d) => iso(d.getTime()))).toEqual([
      "2026-12-02T01:00:00.000Z",
      "2026-12-02T01:30:00.000Z",
      "2026-12-02T02:00:00.000Z",
      "2026-12-02T02:30:00.000Z",
      "2026-12-02T03:00:00.000Z",
    ]);
    expect(openStarts({ tutor, learner, durationMin: 30, now, days: 2 })).toHaveLength(6);
    expect(startLabel(sixty[0]!, "America/New_York")).toBe("Tue 8:00 PM");
  });

  it("skips booked sessions and anything inside the lead time", () => {
    const busy = [{ startsAt: new Date("2026-12-02T01:30:00Z"), durationMin: 60 }];
    const starts = openStarts({ tutor, learner, durationMin: 60, now, days: 2, busy });
    expect(starts.map((d) => iso(d.getTime()))).toEqual(["2026-12-02T02:30:00.000Z", "2026-12-02T03:00:00.000Z"]);
    const late = openStarts({ tutor, learner, durationMin: 60, now: new Date("2026-12-02T00:30:00Z"), days: 1, leadMinutes: 120 });
    expect(late.map((d) => iso(d.getTime()))).toEqual(["2026-12-02T02:30:00.000Z", "2026-12-02T03:00:00.000Z"]);
  });

  it("returns nothing when there's no overlap", () => {
    expect(openStarts({ tutor, learner: { ...learner, windows: [{ weekday: 3, startMinute: 600, endMinute: 660 }] }, durationMin: 30, now, days: 7 })).toEqual([]);
  });
});
