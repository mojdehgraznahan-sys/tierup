-- CreateEnum
CREATE TYPE "LocationKind" AS ENUM ('school_space', 'public_place', 'online');

-- CreateEnum
CREATE TYPE "TeachingStyle" AS ENUM ('step_by_step', 'uses_homework', 'practice_problems', 'practice_quizzes', 'visual', 'test_prep', 'patient_beginners');

-- CreateEnum
CREATE TYPE "MeetPreference" AS ENUM ('online', 'library', 'either');

-- AlterTable
ALTER TABLE "HelpRequest" ADD COLUMN     "meetPref" "MeetPreference",
ADD COLUMN     "path" "Path" NOT NULL DEFAULT 'school';

-- AlterTable
ALTER TABLE "IndependentTutorProfile" ADD COLUMN     "formats" "Format"[] DEFAULT ARRAY['online']::"Format"[];

-- AlterTable
ALTER TABLE "TutoringSession" ADD COLUMN     "learnerCheckInAt" TIMESTAMP(3),
ADD COLUMN     "locationKind" "LocationKind",
ADD COLUMN     "noShowFlaggedAt" TIMESTAMP(3),
ADD COLUMN     "publicPlaceId" TEXT,
ADD COLUMN     "tutorCheckInAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "preferredSpace" TEXT;

-- CreateTable
CREATE TABLE "TutorProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "path" "Path" NOT NULL,
    "displayName" TEXT NOT NULL,
    "headline" TEXT,
    "bio" TEXT,
    "teachingStyles" "TeachingStyle"[] DEFAULT ARRAY[]::"TeachingStyle"[],
    "locationText" TEXT,
    "completeness" INTEGER NOT NULL DEFAULT 0,
    "hiddenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TutorProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicPlace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'library',
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" "UsState" NOT NULL,
    "zip" TEXT NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublicPlace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TutorPlace" (
    "tutorId" TEXT NOT NULL,
    "publicPlaceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TutorPlace_pkey" PRIMARY KEY ("tutorId","publicPlaceId")
);

-- CreateIndex
CREATE UNIQUE INDEX "TutorProfile_userId_path_key" ON "TutorProfile"("userId", "path");

-- CreateIndex
CREATE UNIQUE INDEX "PublicPlace_name_city_key" ON "PublicPlace"("name", "city");

-- CreateIndex
CREATE INDEX "HelpRequest_learnerId_path_idx" ON "HelpRequest"("learnerId", "path");

-- AddForeignKey
ALTER TABLE "TutorProfile" ADD CONSTRAINT "TutorProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TutorPlace" ADD CONSTRAINT "TutorPlace_tutorId_fkey" FOREIGN KEY ("tutorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TutorPlace" ADD CONSTRAINT "TutorPlace_publicPlaceId_fkey" FOREIGN KEY ("publicPlaceId") REFERENCES "PublicPlace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TutoringSession" ADD CONSTRAINT "TutoringSession_publicPlaceId_fkey" FOREIGN KEY ("publicPlaceId") REFERENCES "PublicPlace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: where existing sessions happen. Online stays online; in person on the school path is a
-- school space. (No independent in-person sessions exist yet: that path was online only.)
UPDATE "TutoringSession" SET "locationKind" = 'online' WHERE "format" = 'online';
UPDATE "TutoringSession" SET "locationKind" = 'school_space' WHERE "format" = 'in_person' AND "path" = 'school';
UPDATE "TutoringSession" SET "locationKind" = 'public_place' WHERE "format" = 'in_person' AND "path" = 'independent';
