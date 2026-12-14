import { describe, expect, it } from "vitest";
import { ratedReason, ratingText } from "@/lib/format";
import { hasReview, reviewEditable, reviewFields, shownAverage, starLabel } from "@/lib/review";

// Ratings and reviews (handoff v3): the pure rules in src/lib/review.ts and the rating text (decision Q3).

describe("rating text", () => {
  it("shows the average from 3 ratings, and 'New' before that", () => {
    expect(ratingText(null)).toBe("New · no ratings yet");
    expect(ratingText({ avg: 5, count: 1 })).toBe("New · 1 rating");
    expect(ratingText({ avg: 4.5, count: 2 })).toBe("New · 2 ratings");
    expect(ratingText({ avg: 4.8333, count: 3 })).toBe("★ 4.8 (3)");
    expect(ratingText({ avg: 4.92, count: 13 })).toBe("★ 4.9 (13)");
  });

  it("Match me says 'Rated 4.8 by 13 students' only once the average shows", () => {
    expect(ratedReason({ avg: 4.8, count: 13 })).toBe("Rated 4.8 by 13 students");
    expect(ratedReason({ avg: 5, count: 2 })).toBeNull();
    expect(ratedReason(null)).toBeNull();
  });

  it("shownAverage needs 3 ratings", () => {
    expect(shownAverage({ ratingCount: 2, ratingSum: 10 })).toBeNull();
    expect(shownAverage({ ratingCount: 4, ratingSum: 18 })).toBe(4.5);
  });
});

describe("review fields", () => {
  it("each is optional; a review needs at least one", () => {
    expect(hasReview(reviewFields.parse({}))).toBe(false);
    expect(hasReview(reviewFields.parse({ comment: "   " }))).toBe(false);
    expect(hasReview(reviewFields.parse({ stars: 4 }))).toBe(true);
    expect(hasReview(reviewFields.parse({ tags: ["Patient"] }))).toBe(true);
    expect(hasReview(reviewFields.parse({ comment: "Good" }))).toBe(true);
  });

  it("trims the comment, dedupes tags, and refuses bad values", () => {
    expect(reviewFields.parse({ comment: "  ok  ", tags: ["Patient", "Patient"] })).toEqual({ comment: "ok", tags: ["Patient"] });
    expect(() => reviewFields.parse({ stars: 6 })).toThrow();
    expect(() => reviewFields.parse({ stars: 2.5 })).toThrow();
    expect(() => reviewFields.parse({ tags: ["Funny"] })).toThrow();
    expect(() => reviewFields.parse({ comment: "x".repeat(501) })).toThrow();
  });

  it("labels each star and allows edits for 7 days", () => {
    expect([1, 2, 3, 4, 5].map(starLabel)).toEqual(["1 star: Poor", "2 stars: Fair", "3 stars: Good", "4 stars: Great", "5 stars: Excellent"]);
    const posted = new Date("2026-10-20T20:00:00Z");
    expect(reviewEditable(posted, new Date("2026-10-27T19:59:00Z"))).toBe(true);
    expect(reviewEditable(posted, new Date("2026-10-27T20:00:00Z"))).toBe(false);
  });
});
