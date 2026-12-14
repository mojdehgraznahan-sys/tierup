import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email/send";

const sent: Email[] = [];
vi.mock("@/server/email/send", () => ({
  sendEmail: async (e: Email) => void sent.push(e),
  sendEmailSafely: async (e: Email) => void sent.push(e),
}));

import type { Path } from "@prisma/client";
import { confirmSession } from "@/server/services/lifecycle";
import {
  acceptReview,
  deleteReply,
  deleteReview,
  editReview,
  emailReviewReplies,
  postReview,
  ratingStats,
  ratings,
  replyToReview,
  reportReview,
  reviewsFor,
} from "@/server/services/reviews";
import { moderateReportedReview, reportsQueue } from "@/server/services/moderation";
import { moderateReviewFromSafety, safetyReports } from "@/server/services/trust-safety";
import { awaitingReview } from "@/server/services/sessions";
import { confirmNudges } from "@/server/services/independent-sessions";
import { reviewerLabel } from "@/lib/review";
import { db, makeLearner, makeSchool, makeSubjects, makeTutor, resetDb } from "./helpers";

// Ratings and reviews (handoff v3, Part B; PLAN.md §2 and R1).

const START = new Date("2026-10-20T19:30:00Z"); // Tue Oct 20, 3:30 pm Eastern
const AFTER = new Date("2026-10-20T20:30:00Z");
const DAY = 86400000;

beforeEach(async () => {
  sent.length = 0;
  await resetDb();
});
afterAll(() => db.$disconnect());

async function world() {
  const school = await makeSchool("Home High", ["home.test"]);
  const [algebra] = await makeSubjects("Algebra II");
  const tutor = await makeTutor({ email: "tom@home.test", name: "Tom Tutor", schoolId: school.id, subjects: { [algebra!.id]: "approved" } });
  const staff = await db.user.create({ data: { email: "ms.s@home.test", name: "Ms. Staff", roles: ["staff"], schoolId: school.id, onboardedAt: new Date() } });
  const safety = await db.user.create({ data: { email: "safety@tierup.test", roles: ["trust_safety"], onboardedAt: new Date() } });
  let n = 0;
  /** A learner and a session with the tutor that has ended and isn't confirmed yet. */
  const session = async (opts: { path?: Path; startsAt?: Date } = {}) => {
    n++;
    const learner = await makeLearner({ email: `lea${n}@home.test`, name: `Lea${n} Learner`, schoolId: school.id });
    const path = opts.path ?? "school";
    const thread = await db.thread.create({ data: { learnerId: learner.id, tutorId: tutor.id, subjectId: algebra!.id, path } });
    const s = await db.tutoringSession.create({
      data: {
        threadId: thread.id,
        learnerId: learner.id,
        tutorId: tutor.id,
        subjectId: algebra!.id,
        path,
        format: "online",
        startsAt: opts.startsAt ?? START,
        durationMin: 45,
        ...(path === "independent" ? { sessionType: "volunteer" as const, paymentStatus: "none" as const } : {}),
      },
    });
    return { learner, sessionId: s.id, threadId: thread.id };
  };
  /** Confirmed as happened, with a review from these fields. */
  const reviewed = async (fields: { stars?: number | null; tags?: ("Patient" | "On time" | "Prepared" | "Explained clearly")[]; comment?: string | null }, path: Path = "school") => {
    const s = await session({ path });
    await confirmSession(s.learner.id, s.sessionId, { outcome: "happened", ...fields }, AFTER);
    return { ...s, review: await db.review.findUniqueOrThrow({ where: { sessionId: s.sessionId } }) };
  };
  return { school, algebra: algebra!, tutor, staff, safety, session, reviewed };
}

describe("posting a review (SPEC_REVIEWS §2, §5)", () => {
  it("posts stars, tags and a comment with the outcome, labelled by grade, subject and month", async () => {
    const w = await world();
    const s = await w.session();
    const { toast } = await confirmSession(s.learner.id, s.sessionId, { outcome: "happened", stars: 4, tags: ["Patient"], comment: "  Clear and calm.  " }, AFTER);
    expect(toast).toMatch(/Your review is on Tom T\.'s profile\.$/);
    const r = await db.review.findUniqueOrThrow({ where: { sessionId: s.sessionId } });
    expect(r).toMatchObject({ stars: 4, tags: ["Patient"], comment: "Clear and calm.", commentOriginal: null, tutorId: w.tutor.id, path: "school", reviewerLabel: "10th grader · Algebra II · Oct" });
  });

  it("confirms without a review when nothing is filled in, and posts nothing for a no-show or a problem", async () => {
    const w = await world();
    const a = await w.session();
    const { toast } = await confirmSession(a.learner.id, a.sessionId, { outcome: "happened", stars: null, tags: [], comment: "   " }, AFTER);
    expect(toast).not.toMatch(/review/);
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: a.sessionId } })).toMatchObject({ confirmation: "happened", status: "completed" });
    const b = await w.session();
    await confirmSession(b.learner.id, b.sessionId, { outcome: "no_show", stars: 5, comment: "Never came" }, AFTER);
    const c = await w.session();
    await confirmSession(c.learner.id, c.sessionId, { outcome: "problem", tags: ["Patient"], note: "Left after 10 minutes" }, AFTER);
    expect(await db.review.count()).toBe(0);
    expect(await db.tutoringSession.findUniqueOrThrow({ where: { id: c.sessionId } })).toMatchObject({ confirmation: "problem", confirmationNote: "Left after 10 minutes" });
  });

  it("validates each field: stars 1–5, comment up to 500, tags from the list", async () => {
    const w = await world();
    const s = await w.session();
    await expect(confirmSession(s.learner.id, s.sessionId, { outcome: "happened", stars: 0 }, AFTER)).rejects.toThrow(/1 to 5/);
    await expect(confirmSession(s.learner.id, s.sessionId, { outcome: "happened", comment: "x".repeat(501) }, AFTER)).rejects.toThrow(/500/);
    // @ts-expect-error a tag that isn't on the list
    await expect(confirmSession(s.learner.id, s.sessionId, { outcome: "happened", tags: ["Funny"] }, AFTER)).rejects.toThrow();
    await confirmSession(s.learner.id, s.sessionId, { outcome: "happened", comment: `  ${"x".repeat(500)}  ` }, AFTER);
    expect((await db.review.findFirstOrThrow()).comment).toHaveLength(500);
  });

  it("postReview: only the session's learner, only after 'It happened', once", async () => {
    const w = await world();
    const s = await w.session();
    await expect(postReview(s.learner.id, s.sessionId, { stars: 5 })).rejects.toThrow(/confirmed it happened/);
    await confirmSession(s.learner.id, s.sessionId, { outcome: "happened" }, AFTER);
    await expect(postReview(w.tutor.id, s.sessionId, { stars: 5 })).rejects.toThrow(/your own sessions/);
    await expect(postReview(s.learner.id, s.sessionId, { tags: [] })).rejects.toThrow(/Add stars, a tag or a comment/);
    await postReview(s.learner.id, s.sessionId, { stars: 5 });
    await expect(postReview(s.learner.id, s.sessionId, { stars: 4 })).rejects.toThrow(/already reviewed/);
    const ns = await w.session();
    await confirmSession(ns.learner.id, ns.sessionId, { outcome: "no_show" }, AFTER);
    await expect(postReview(ns.learner.id, ns.sessionId, { stars: 1 })).rejects.toThrow(/confirmed it happened/);
    expect(await db.review.count()).toBe(1);
  });

  it("the database refuses a review with nothing in it, or stars out of range", async () => {
    const w = await world();
    const s = await w.session();
    const base = { sessionId: s.sessionId, learnerId: s.learner.id, tutorId: w.tutor.id, path: "school" as const, reviewerLabel: "x" };
    await expect(db.review.create({ data: base })).rejects.toThrow(/Review_something_check/);
    await expect(db.review.create({ data: { ...base, stars: 6 } })).rejects.toThrow(/Review_stars_check/);
    await expect(db.review.create({ data: { ...base, comment: "x".repeat(501) } })).rejects.toThrow(/Review_comment_length_check/);
  });

  it("labels learners with no grade as college students", () => {
    expect(reviewerLabel(null, "Calculus", new Date("2026-03-02T15:00:00Z"))).toBe("College student · Calculus · Mar");
    expect(reviewerLabel(11, "Biology", new Date("2026-11-01T02:00:00Z"))).toBe("11th grader · Biology · Oct");
  });
});

describe("personal details in comments and replies (decision Q9)", () => {
  it("removes a phone number from the comment, posts the rest with the stars, keeps the original and opens a report", async () => {
    const w = await world();
    const s = await w.session();
    const { toast } = await confirmSession(s.learner.id, s.sessionId, { outcome: "happened", stars: 5, comment: "Great help! Text me at 571-555-0199" }, AFTER);
    expect(toast).toMatch(/We removed contact details from your comment\.$/);
    const r = await db.review.findFirstOrThrow();
    expect(r).toMatchObject({ stars: 5, comment: "Great help! Text me at [removed]", commentOriginal: "Great help! Text me at 571-555-0199", commentStatus: "visible" });
    const report = await db.report.findFirstOrThrow();
    expect(report).toMatchObject({ automatic: true, reviewId: r.id, path: "school", againstUserId: s.learner.id });
    expect(report.reason).toMatch(/^Personal details removed from a review comment \(auto-flagged: phone number, request to talk elsewhere\)/);
    expect((await reviewsFor(w.tutor.id, "school")).reviews[0]!.comment).toBe("Great help! Text me at [removed]");
  });

  it.each([
    ["an email", "Email me maya.r@gmail.com", "Email me [removed]"],
    ["a handle", "follow @maya_studies for notes", "follow [removed] for notes"],
    ["a cashtag", "tip me $mayaR", "tip me [removed]"],
    ["a link", "notes at https://linktr.ee/maya ok", "notes at [removed] ok"],
    ["an address", "come to 4210 Oak Hill Dr after", "come to [removed] after"],
  ])("removes %s", async (_kind, comment, shown) => {
    const w = await world();
    const { review } = await w.reviewed({ comment });
    expect(review).toMatchObject({ comment: shown, commentOriginal: comment });
  });

  it("phrases with no details still open a report, and the comment posts as is", async () => {
    const w = await world();
    const { review } = await w.reviewed({ stars: 4, comment: "add me on snap, so helpful" });
    expect(review).toMatchObject({ comment: "add me on snap, so helpful", commentOriginal: null });
    expect((await db.report.findFirstOrThrow()).reason).toMatch(/^Possible off-platform contact in a review comment/);
  });

  it("removes details from the tutor's reply too", async () => {
    const w = await world();
    const { review } = await w.reviewed({ stars: 5 });
    await replyToReview(w.tutor.id, review.id, "Thanks! Call 202-555-0143 anytime");
    expect(await db.review.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ reply: "Thanks! Call [removed] anytime", replyOriginal: "Thanks! Call 202-555-0143 anytime" });
    expect(await db.report.findFirstOrThrow({ where: { reviewId: review.id } })).toMatchObject({ againstUserId: w.tutor.id, automatic: true });
  });
});

describe("rating stats (SPEC_REVIEWS §2 rule 3)", () => {
  it("counts stars only in the average; comment-only and tags-only reviews show but don't count", async () => {
    const w = await world();
    await w.reviewed({ stars: 5 });
    await w.reviewed({ stars: 4, comment: "Good" });
    await w.reviewed({ stars: 3, tags: ["On time"] });
    await w.reviewed({ comment: "Comment only" });
    await w.reviewed({ tags: ["Patient"] });
    const stats = (await ratingStats([w.tutor.id], "school")).get(w.tutor.id)!;
    expect(stats).toEqual({ ratingCount: 3, ratingSum: 12, counts: [0, 0, 1, 1, 1], commentCount: 2, reviewCount: 5 });
    expect((await ratings([w.tutor.id], "school")).get(w.tutor.id)).toEqual({ avg: 4, count: 3 });
    expect((await reviewsFor(w.tutor.id, "school")).reviews).toHaveLength(5);
  });

  it("hidden reviews leave the stats and the list; a hidden comment leaves the comment count only", async () => {
    const w = await world();
    const a = await w.reviewed({ stars: 1, comment: "Bad" });
    const b = await w.reviewed({ stars: 5, comment: "Great" });
    const reportA = await db.report.findFirstOrThrow({ where: { reviewId: a.review.id } }); // the low-rating report
    await moderateReportedReview(w.staff, reportA.id, "hide_review");
    await reportReview(w.tutor.id, b.review.id, { reason: "Not about me" });
    const reportB = await db.report.findFirstOrThrow({ where: { reviewId: b.review.id } });
    await moderateReportedReview(w.staff, reportB.id, "hide_comment");

    expect((await ratingStats([w.tutor.id], "school")).get(w.tutor.id)).toEqual({ ratingCount: 1, ratingSum: 5, counts: [0, 0, 0, 0, 1], commentCount: 0, reviewCount: 1 });
    const list = (await reviewsFor(w.tutor.id, "school")).reviews;
    expect(list.map((r) => [r.stars, r.comment])).toEqual([[5, null]]);

    await moderateReportedReview(w.staff, reportA.id, "restore");
    expect((await ratingStats([w.tutor.id], "school")).get(w.tutor.id)!.ratingCount).toBe(2);
    expect((await db.report.findUniqueOrThrow({ where: { id: reportA.id } })).actions).toEqual(["hide_review", "restore"]);
  });

  it("an empty tutor has zero stats and no average", async () => {
    const w = await world();
    expect((await ratingStats([w.tutor.id], "school")).get(w.tutor.id)).toMatchObject({ ratingCount: 0, reviewCount: 0 });
    expect((await ratings([w.tutor.id], "school")).has(w.tutor.id)).toBe(false);
  });
});

describe("public reads (SPEC_REVIEWS §5 rule 4)", () => {
  it("never return the learner's id, page newest first, and mark the viewer's own review", async () => {
    const w = await world();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const s = await w.session();
      await confirmSession(s.learner.id, s.sessionId, { outcome: "happened", stars: 5 }, new Date(AFTER.getTime() + i * 60000));
      ids.push(s.learner.id);
    }
    const first = await reviewsFor(w.tutor.id, "school", { take: 3, viewerId: ids[3] });
    expect(first.reviews).toHaveLength(3);
    expect(first.reviews[0]!.mine).toBe(true);
    expect(first.reviews.slice(1).every((r) => !r.mine)).toBe(true);
    const json = JSON.stringify(first);
    for (const id of ids) expect(json).not.toContain(id);
    expect(Object.keys(first.reviews[0]!).sort()).toEqual(["accepted", "comment", "createdAt", "id", "mine", "replyAt", "reply", "reviewerLabel", "stars", "tags"].sort());
    const second = await reviewsFor(w.tutor.id, "school", { take: 3, cursor: first.nextCursor });
    expect(second.reviews).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });
});

describe("the learner edits or deletes for 7 days (decision Q2)", () => {
  it("edits within 7 days (re-checking the comment) and refuses after, and refuses other people", async () => {
    const w = await world();
    const { review, learner } = await w.reviewed({ stars: 5 });
    await expect(editReview(w.tutor.id, review.id, { stars: 1 })).rejects.toThrow(/your own review/);
    const { toast } = await editReview(learner.id, review.id, { stars: 2, comment: "Changed: dm me @tom_t" }, new Date(AFTER.getTime() + DAY));
    expect(toast).toMatch(/removed contact details/);
    expect(await db.review.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ stars: 2, comment: "Changed: dm me [removed]" });
    // The comment filter and the new low rating each open a report.
    expect((await db.report.findMany({ where: { reviewId: review.id } })).map((r) => r.reason.split(" (")[0]!.split(":")[0]).sort()).toEqual([
      "Low rating",
      "Personal details removed from a review comment",
    ]);
    await expect(editReview(learner.id, review.id, { stars: null, tags: [], comment: "" }, new Date(AFTER.getTime() + DAY))).rejects.toThrow(/or delete the review/);
    await expect(editReview(learner.id, review.id, { stars: 4 }, new Date(AFTER.getTime() + 7 * DAY + 1))).rejects.toThrow(/7 days/);
  });

  it("deletes within 7 days; the session stays confirmed", async () => {
    const w = await world();
    const { review, learner, sessionId } = await w.reviewed({ stars: 5 });
    await expect(deleteReview(learner.id, review.id, new Date(AFTER.getTime() + 8 * DAY))).rejects.toThrow(/7 days/);
    await deleteReview(learner.id, review.id, new Date(AFTER.getTime() + DAY));
    expect(await db.review.count()).toBe(0);
    expect((await db.tutoringSession.findUniqueOrThrow({ where: { id: sessionId } })).confirmation).toBe("happened");
  });
});

describe("the tutor accepts and replies (decision Q1)", () => {
  it("only the reviewed tutor; accept is once; one reply, editable and deletable", async () => {
    const w = await world();
    const other = await makeTutor({ email: "otto@home.test", name: "Otto Other", schoolId: w.school.id, subjects: { [w.algebra.id]: "approved" } });
    const { review } = await w.reviewed({ stars: 5, comment: "Great" });
    await expect(acceptReview(other.id, review.id)).rejects.toThrow(/your own sessions/);
    await expect(replyToReview(other.id, review.id, "Hi")).rejects.toThrow(/your own sessions/);

    await acceptReview(w.tutor.id, review.id, AFTER);
    await acceptReview(w.tutor.id, review.id, new Date(AFTER.getTime() + DAY));
    expect((await db.review.findUniqueOrThrow({ where: { id: review.id } })).acceptedAt).toEqual(AFTER);

    expect((await replyToReview(w.tutor.id, review.id, "Thanks, Lea!", AFTER)).toast).toBe("Reply posted");
    expect((await replyToReview(w.tutor.id, review.id, "Thanks so much!", new Date(AFTER.getTime() + DAY))).toast).toBe("Reply updated");
    const r = (await reviewsFor(w.tutor.id, "school")).reviews[0]!;
    expect(r).toMatchObject({ accepted: true, reply: "Thanks so much!", replyAt: AFTER });

    await expect(replyToReview(w.tutor.id, review.id, "   ")).rejects.toThrow(/Write a reply/);
    await deleteReply(w.tutor.id, review.id);
    expect((await reviewsFor(w.tutor.id, "school")).reviews[0]!.reply).toBeNull();
  });

  it("emails the learner once, 15 minutes after the first reply", async () => {
    const w = await world();
    const { review, learner } = await w.reviewed({ stars: 5 });
    sent.length = 0;
    await replyToReview(w.tutor.id, review.id, "Thank you!", AFTER);
    expect((await emailReviewReplies(new Date(AFTER.getTime() + 10 * 60000))).sent).toBe(0);
    expect((await emailReviewReplies(new Date(AFTER.getTime() + 16 * 60000))).sent).toBe(1);
    expect(sent.map((e) => [e.to, e.subject])).toEqual([[learner.email, "Tom T. replied to your review"]]);
    await replyToReview(w.tutor.id, review.id, "Edited", new Date(AFTER.getTime() + 20 * 60000));
    expect((await emailReviewReplies(new Date(AFTER.getTime() + DAY))).sent).toBe(0);
  });

  it("a hidden reply leaves the profile but stays for moderators", async () => {
    const w = await world();
    const { review } = await w.reviewed({ stars: 5 });
    await replyToReview(w.tutor.id, review.id, "Thanks");
    await reportReview(w.staff.id, review.id);
    const report = await db.report.findFirstOrThrow({ where: { reviewId: review.id } });
    await moderateReportedReview(w.staff, report.id, "hide_reply");
    expect((await reviewsFor(w.tutor.id, "school")).reviews[0]!.reply).toBeNull();
    const queued = (await reportsQueue(w.staff)).find((r) => r.id === report.id)!;
    expect(queued.review).toMatchObject({ reply: "Thanks", replyHidden: true, reviewerLabel: "10th grader · Algebra II · Oct" });
  });
});

describe("reports and isolation (SPEC_REVIEWS §2 rule 7, §5 rule 5)", () => {
  it("school reviews go to school staff only, independent ones to Trust & Safety only", async () => {
    const w = await world();
    const school = await w.reviewed({ stars: 5, comment: "School review" }, "school");
    const indep = await w.reviewed({ stars: 5, comment: "Independent review" }, "independent");
    expect((await reportReview(w.tutor.id, school.review.id, { reason: "Unfair" })).toast).toMatch(/School staff/);
    expect((await reportReview(w.tutor.id, indep.review.id)).toast).toMatch(/Trust & Safety/);
    await expect(reportReview(w.tutor.id, indep.review.id)).rejects.toThrow(/already reported/);

    const staffQueue = await reportsQueue(w.staff);
    const tsQueue = await safetyReports(w.safety);
    expect(staffQueue.map((r) => r.review?.comment)).toEqual(["School review"]);
    expect(staffQueue[0]!.reason).toBe("Review reported by the tutor: Unfair");
    expect(tsQueue.map((r) => r.review?.comment)).toEqual(["Independent review"]);

    const schoolReport = staffQueue[0]!.id;
    const indepReport = tsQueue[0]!.id;
    await expect(moderateReviewFromSafety(w.safety, schoolReport, "hide_review")).rejects.toThrow(/Report not found/);
    await expect(moderateReportedReview(w.staff, indepReport, "hide_review")).rejects.toThrow(/isn't at your school/);
    await moderateReviewFromSafety(w.safety, indepReport, "hide_comment");
    expect((await reviewsFor(w.tutor.id, "independent")).reviews[0]!.comment).toBeNull();
  });

  it("ratings never cross paths", async () => {
    const w = await world();
    await w.reviewed({ stars: 5 }, "school");
    await w.reviewed({ stars: 1 }, "independent");
    expect((await ratings([w.tutor.id], "school")).get(w.tutor.id)).toEqual({ avg: 5, count: 1 });
    expect((await ratings([w.tutor.id], "independent")).get(w.tutor.id)).toEqual({ avg: 1, count: 1 });
    expect((await reviewsFor(w.tutor.id, "school")).reviews).toHaveLength(1);
  });

  it("tutors can't hide or delete reviews: there's no way for them to", async () => {
    const w = await world();
    const { review } = await w.reviewed({ stars: 1 });
    await expect(deleteReview(w.tutor.id, review.id)).rejects.toThrow(/your own review/);
    await expect(editReview(w.tutor.id, review.id, { stars: 5 })).rejects.toThrow(/your own review/);
  });
});

describe("the parent's copy (decision Q5)", () => {
  it("emails the parent on file a copy of the review", async () => {
    const w = await world();
    const s = await w.session();
    sent.length = 0;
    await confirmSession(s.learner.id, s.sessionId, { outcome: "happened", stars: 4, tags: ["Prepared"], comment: "Call 571-555-0199" }, AFTER);
    const copy = sent.find((e) => e.subject === "Lea1 L. reviewed their Algebra II session")!;
    expect(copy.to).toBe(`parent+${s.learner.email}`);
    expect(copy.text).toContain("★★★★☆");
    expect(copy.text).toContain('Comment: "Call [removed]"');
    expect(copy.text).not.toContain("571-555-0199");
  });

  it("sends none when the parent turned FYI emails off, or for a confirmation without a review", async () => {
    const w = await world();
    const a = await w.session();
    await db.user.update({ where: { id: a.learner.id }, data: { parentSummariesOff: true } });
    await confirmSession(a.learner.id, a.sessionId, { outcome: "happened", stars: 5 }, AFTER);
    const b = await w.session();
    await confirmSession(b.learner.id, b.sessionId, { outcome: "happened" }, AFTER);
    expect(sent.filter((e) => e.subject.includes("reviewed their"))).toEqual([]);
  });

  it("on the independent path, links the parent to the session's payment page", async () => {
    const w = await world();
    const s = await w.session({ path: "independent" });
    await db.tutoringSession.update({ where: { id: s.sessionId }, data: { payToken: "pay-tok" } });
    await confirmSession(s.learner.id, s.sessionId, { outcome: "happened", stars: 5 }, AFTER);
    const copy = sent.find((e) => e.subject.includes("reviewed their"))!;
    expect(copy.text).toContain("/pay/pay-tok");
  });
});

describe("the outcome on the session (school path)", () => {
  it("confirming without a review clears 'How did it go?' and stops the nudges", async () => {
    const w = await world();
    const s = await w.session();
    expect(await awaitingReview(s.learner.id, "school", AFTER)).toHaveLength(1);
    await confirmSession(s.learner.id, s.sessionId, { outcome: "happened" }, AFTER);
    expect(await awaitingReview(s.learner.id, "school", AFTER)).toHaveLength(0);
    expect(await db.hourLog.count()).toBe(1);
    expect((await confirmNudges(new Date(AFTER.getTime() + 2 * DAY))).sent).toBe(0);
  });
});

describe("editing keeps what moderators need", () => {
  it("saving the redacted comment unchanged keeps the original", async () => {
    const w = await world();
    const { review, learner } = await w.reviewed({ stars: 5, comment: "Call 571-555-0199" });
    await editReview(learner.id, review.id, { stars: 4, comment: "Call [removed]" }, new Date(AFTER.getTime() + DAY));
    expect(await db.review.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ stars: 4, comment: "Call [removed]", commentOriginal: "Call 571-555-0199" });
  });
});

describe("the parent's payment page (decision Q5)", () => {
  it("shows the child's review only through the parent's link", async () => {
    const { checkoutView } = await import("@/server/services/independent-booking");
    const w = await world();
    const s = await w.session({ path: "independent" });
    await db.tutoringSession.update({ where: { id: s.sessionId }, data: { payToken: "tok-parent", payMethod: "direct", sessionType: "paid", priceCents: 2000, rateCentsAtBooking: 2000 } });
    await confirmSession(s.learner.id, s.sessionId, { outcome: "happened", stars: 4, comment: "Email me tutor@x.com" }, AFTER);
    expect((await checkoutView({ payToken: "tok-parent" }))!.review).toMatchObject({ stars: 4, comment: "Email me [removed]", hidden: false });
    expect((await checkoutView({ learnerId: s.learner.id, sessionId: s.sessionId }))!.review).toBeNull();
  });
});
