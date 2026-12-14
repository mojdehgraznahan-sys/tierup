import { execSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The reviews_v3 migration's backfill (PLAN.md §1), run on a database at the schema just before it: outcomes move
// to the session, rows that weren't reviews go, labels are filled in, and personal details come out of comments.

const MIGRATION = "20261213200000_reviews_v3";
const ADMIN_URL = "postgresql://tierup:tierup@localhost:5433/postgres";
const DB = "tierup_migration_test";
const URL = `postgresql://tierup:tierup@localhost:5433/${DB}`;
const root = path.resolve(__dirname, "../..");

let client: pg.Client;
let dir: string;

async function admin(sql: string) {
  const c = new pg.Client({ connectionString: ADMIN_URL });
  await c.connect();
  await c.query(sql);
  await c.end();
}

beforeAll(async () => {
  await admin(`DROP DATABASE IF EXISTS ${DB}`);
  await admin(`CREATE DATABASE ${DB}`);
  // Every migration before reviews_v3, next to a copy of the schema (Prisma reads the folder beside it).
  dir = mkdtempSync(path.join(tmpdir(), "reviews-v3-"));
  cpSync(path.join(root, "prisma/schema.prisma"), path.join(dir, "schema.prisma"));
  cpSync(path.join(root, "prisma/migrations"), path.join(dir, "migrations"), { recursive: true, filter: (src) => !src.includes(MIGRATION) });
  execSync(`npx prisma migrate deploy --schema ${path.join(dir, "schema.prisma")}`, { cwd: root, env: { ...process.env, DATABASE_URL: URL, DIRECT_URL: URL }, stdio: "pipe" });
  client = new pg.Client({ connectionString: URL });
  await client.connect();
}, 120000);

afterAll(async () => {
  await client?.end();
  await admin(`DROP DATABASE IF EXISTS ${DB}`);
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const q = (sql: string, params: unknown[] = []) => client.query(sql, params);

describe("reviews_v3 migration", () => {
  it("moves outcomes, drops non-reviews, labels the rest and redacts old comments", async () => {
    await q(`INSERT INTO "User" (id, email, grade, "updatedAt") VALUES ('lea', 'lea@x.test', 10, now()), ('cam', 'cam@x.test', NULL, now()), ('tom', 'tom@x.test', 12, now())`);
    await q(`INSERT INTO "Subject" (id, name, "group") VALUES ('alg', 'Algebra II', 'Math')`);
    const session = async (id: string, learner: string, p: "school" | "independent", confirmation: string | null = null) => {
      await q(`INSERT INTO "Thread" (id, "learnerId", "tutorId", "subjectId", path, "updatedAt") VALUES ($1, $2, 'tom', 'alg', $3, now())`, [`t-${id}`, learner, p]);
      await q(
        `INSERT INTO "TutoringSession" (id, "threadId", "learnerId", "tutorId", "subjectId", "startsAt", format, path, status, confirmation, "updatedAt")
         VALUES ($1, $2, $3, 'tom', 'alg', '2026-10-20T19:30:00Z', 'online', $4, 'completed', $5, now())`,
        [id, `t-${id}`, learner, p, confirmation],
      );
    };
    const review = (id: string, session: string, learner: string, happened: string, stars: number | null, comment: string | null, tags: string[] = []) =>
      q(`INSERT INTO "Review" (id, "sessionId", "learnerId", happened, stars, comment, tags, "createdAt") VALUES ($1, $2, $3, $4, $5, $6, $7, '2026-10-21T15:00:00Z')`, [
        id, session, learner, happened, stars, comment, tags,
      ]);

    await session("s-good", "lea", "school");
    await review("r-good", "s-good", "lea", "yes", 5, "Great tutor! Text me at 571-555-0199 or maya.r@gmail.com");
    await session("s-noshow", "lea", "school");
    await review("r-noshow", "s-noshow", "lea", "no_show", null, "Never came");
    await session("s-problem", "cam", "independent", "problem");
    await review("r-problem", "s-problem", "cam", "cut_short", 2, "Left early");
    await session("s-empty", "lea", "school");
    await review("r-empty", "s-empty", "lea", "yes", null, "  ");
    await session("s-snap", "cam", "independent", "happened");
    await review("r-snap", "s-snap", "cam", "yes", null, "add me on snap", ["Patient"]);

    await q(readFileSync(path.join(root, "prisma/migrations", MIGRATION, "migration.sql"), "utf8"));

    const sessions = (await q(`SELECT id, confirmation, "confirmationNote" FROM "TutoringSession" ORDER BY id`)).rows;
    expect(sessions).toEqual([
      { id: "s-empty", confirmation: "happened", confirmationNote: null },
      { id: "s-good", confirmation: "happened", confirmationNote: null },
      { id: "s-noshow", confirmation: "no_show", confirmationNote: "Never came" },
      // Already set on the independent path: kept.
      { id: "s-problem", confirmation: "problem", confirmationNote: "Left early" },
      { id: "s-snap", confirmation: "happened", confirmationNote: null },
    ]);

    const reviews = (await q(`SELECT id, "tutorId", path, stars, comment, "commentOriginal", "reviewerLabel" FROM "Review" ORDER BY id`)).rows;
    expect(reviews).toEqual([
      {
        id: "r-good",
        tutorId: "tom",
        path: "school",
        stars: 5,
        comment: "Great tutor! Text me at [removed] or [removed]",
        commentOriginal: "Great tutor! Text me at 571-555-0199 or maya.r@gmail.com",
        reviewerLabel: "10th grader · Algebra II · Oct",
      },
      { id: "r-snap", tutorId: "tom", path: "independent", stars: null, comment: "add me on snap", commentOriginal: null, reviewerLabel: "College student · Algebra II · Oct" },
    ]);

    const reports = (await q(`SELECT "reviewId", path, automatic, reason FROM "Report" ORDER BY "reviewId"`)).rows;
    expect(reports).toEqual([
      { reviewId: "r-good", path: "school", automatic: true, reason: "Personal details removed from a review comment (auto-flagged)" },
      { reviewId: "r-snap", path: "independent", automatic: true, reason: "Possible off-platform contact in a review comment (auto-flagged)" },
    ]);

    await expect(q(`INSERT INTO "Review" (id, "sessionId", "learnerId", "tutorId", path, "reviewerLabel", "updatedAt") VALUES ('bad', 's-empty', 'lea', 'tom', 'school', 'x', now())`)).rejects.toThrow(
      /Review_something_check/,
    );
  });
});
