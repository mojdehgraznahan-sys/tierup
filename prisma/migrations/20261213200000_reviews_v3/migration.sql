-- Ratings and reviews (handoff v3, Part B; PLAN.md §1). The learner's "did it happen?" answer moves to
-- TutoringSession.confirmation on both paths, and Review keeps only real reviews: stars, a comment or tags.

CREATE TYPE "ReviewVisibility" AS ENUM ('visible', 'hidden');

ALTER TABLE "TutoringSession" ADD COLUMN "confirmationNote" TEXT;
ALTER TABLE "Report" ADD COLUMN "reviewId" TEXT;

ALTER TABLE "Review"
  ADD COLUMN "tutorId" TEXT,
  ADD COLUMN "path" "Path",
  ADD COLUMN "commentOriginal" TEXT,
  ADD COLUMN "commentStatus" "ReviewVisibility" NOT NULL DEFAULT 'visible',
  ADD COLUMN "status" "ReviewVisibility" NOT NULL DEFAULT 'visible',
  ADD COLUMN "reviewerLabel" TEXT,
  ADD COLUMN "acceptedAt" TIMESTAMP(3),
  ADD COLUMN "reply" TEXT,
  ADD COLUMN "replyOriginal" TEXT,
  ADD COLUMN "replyAt" TIMESTAMP(3),
  ADD COLUMN "replyStatus" "ReviewVisibility" NOT NULL DEFAULT 'visible',
  ADD COLUMN "replyEmailedAt" TIMESTAMP(3),
  ADD COLUMN "updatedAt" TIMESTAMP(3);

-- 1. The outcome goes on the session (the independent path already set it), plus any "No-show" or "Problem" note.
UPDATE "TutoringSession" s
  SET "confirmation" = (CASE r."happened" WHEN 'yes' THEN 'happened' WHEN 'no_show' THEN 'no_show' ELSE 'problem' END)::"SessionConfirmation",
      "confirmedAt" = r."createdAt"
  FROM "Review" r
  WHERE r."sessionId" = s.id AND s."confirmation" IS NULL;
UPDATE "TutoringSession" s
  SET "confirmationNote" = r."comment"
  FROM "Review" r
  WHERE r."sessionId" = s.id AND r."happened" <> 'yes' AND r."comment" IS NOT NULL;

-- 3 (before 2, so nothing is filled in for rows about to go). Rows that weren't reviews.
DELETE FROM "Review"
  WHERE "happened" <> 'yes'
     OR ("stars" IS NULL AND NULLIF(btrim(coalesce("comment", '')), '') IS NULL AND cardinality("tags") = 0);
UPDATE "Review" SET "comment" = NULL WHERE btrim("comment") = '';
UPDATE "Review" SET "stars" = NULL WHERE "stars" NOT BETWEEN 1 AND 5;

-- 2. The tutor, the path and the reviewer label ("10th grader · Algebra II · Oct"), fixed now.
UPDATE "Review" r
  SET "tutorId" = s."tutorId",
      "path" = s."path",
      "updatedAt" = r."createdAt",
      "reviewerLabel" =
        (CASE WHEN u."grade" IS NOT NULL THEN u."grade" || 'th grader' ELSE 'College student' END)
        || ' · ' || sub."name"
        || ' · ' || to_char(r."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/New_York', 'Mon')
  FROM "TutoringSession" s
  JOIN "User" u ON u.id = s."learnerId"
  JOIN "Subject" sub ON sub.id = s."subjectId"
  WHERE s.id = r."sessionId";

-- 4. Personal details come out of every existing comment (decision Q9), the same patterns as
--    src/lib/moderation.ts redactContactInfo(): emails, links, street addresses, phone numbers, @handles, $cashtags.
--    The original is kept for moderators, and each one opens a report. Comments are capped at 500 characters.
UPDATE "Review" SET "commentOriginal" = "comment" WHERE "comment" IS NOT NULL;
UPDATE "Review" SET "comment" =
  regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    "comment",
    '[[:alnum:]_.+-]+@[[:alnum:]_-]+\.[[:alpha:]]{2,}', '[removed]', 'g'),
    '(https?://|www\.)[^[:space:]<>"]+', '[removed]', 'gi'),
    '\m([[:alnum:]-]+\.)+(com|net|org|io|me|co|us|edu|gov|gg|app|dev|ly|link|tv|info|biz|xyz|site|page)\M(/[^[:space:]<>"]*)?', '[removed]', 'gi'),
    '\m[0-9]{1,6}[[:space:]]+([NSEW]\.?[[:space:]]+)?([A-Z][[:alnum:]_''-]*[[:space:]]+){1,3}(Street|street|St|st|Avenue|avenue|Ave|ave|Road|road|Rd|rd|Boulevard|boulevard|Blvd|blvd|Drive|drive|Dr|dr|Lane|lane|Ln|ln|Court|court|Ct|ct|Way|way|Place|place|Pl|pl|Terrace|terrace|Ter|ter|Circle|circle|Cir|cir|Parkway|parkway|Pkwy|pkwy|Highway|highway|Hwy|hwy|Pike|pike)\M\.?', '[removed]', 'g'),
    '(\+?1[[:space:].-]?)?\(?\m[0-9]{3}\)?[[:space:].-]?[0-9]{3}[[:space:].-]?[0-9]{4}\M', '[removed]', 'g'),
    '(^|[[:space:]])@[[:alnum:]_.]{3,}', '\1[removed]', 'gi'),
    '(^|[[:space:]])\$[[:alpha:]][[:alnum:]_-]{2,}', '\1[removed]', 'gi')
  WHERE "comment" IS NOT NULL;
UPDATE "Review" SET "comment" = left("comment", 500) WHERE char_length("comment") > 500;

INSERT INTO "Report" ("id", "reporterId", "againstUserId", "sessionId", "reviewId", "reason", "automatic", "path", "updatedAt")
  SELECT 'rv3' || md5(r.id || clock_timestamp()::text), NULL, r."learnerId", r."sessionId", r.id,
         CASE WHEN r."comment" <> r."commentOriginal"
           THEN 'Personal details removed from a review comment (auto-flagged)'
           ELSE 'Possible off-platform contact in a review comment (auto-flagged)' END,
         true, r."path", now()
  FROM "Review" r
  WHERE r."commentOriginal" IS NOT NULL
    AND (r."comment" <> r."commentOriginal"
      OR r."commentOriginal" ~* '\m(venmo|zelle|cash ?app|paypal|snap(chat)?|insta(gram)?|tiktok|discord|whats ?app|telegram|kik)\M|\m(text|call|dm|facetime) me\M|\mmy (number|cell|phone|snap|insta|handle)\M');

UPDATE "Review" SET "commentOriginal" = NULL WHERE "commentOriginal" = "comment";

-- 5. Required columns, the old outcome column, and the rules in the database too.
ALTER TABLE "Review"
  ALTER COLUMN "tutorId" SET NOT NULL,
  ALTER COLUMN "path" SET NOT NULL,
  ALTER COLUMN "reviewerLabel" SET NOT NULL,
  ALTER COLUMN "updatedAt" SET NOT NULL,
  DROP COLUMN "happened";
DROP TYPE "Happened";

ALTER TABLE "Review"
  ADD CONSTRAINT "Review_stars_check" CHECK ("stars" IS NULL OR "stars" BETWEEN 1 AND 5),
  ADD CONSTRAINT "Review_something_check" CHECK ("stars" IS NOT NULL OR "comment" IS NOT NULL OR cardinality("tags") > 0),
  ADD CONSTRAINT "Review_comment_length_check" CHECK (char_length("comment") <= 500),
  ADD CONSTRAINT "Review_reply_length_check" CHECK (char_length("reply") <= 500);

CREATE INDEX "Review_tutorId_path_createdAt_idx" ON "Review"("tutorId", "path", "createdAt");

ALTER TABLE "Review" ADD CONSTRAINT "Review_tutorId_fkey" FOREIGN KEY ("tutorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Report" ADD CONSTRAINT "Report_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE SET NULL ON UPDATE CASCADE;
