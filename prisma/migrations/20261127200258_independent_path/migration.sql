-- CreateEnum
CREATE TYPE "Path" AS ENUM ('school', 'independent');

-- CreateEnum
CREATE TYPE "IdVerificationStatus" AS ENUM ('pending', 'verified', 'failed');

-- CreateEnum
CREATE TYPE "PayoutProvider" AS ENUM ('stripe_bank', 'paypal', 'debit_instant');

-- CreateEnum
CREATE TYPE "PayoutSchedule" AS ENUM ('weekly', 'biweekly', 'monthly');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('scheduled', 'paid', 'failed');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('none', 'pending', 'held', 'captured', 'refunded', 'disputed');

-- CreateEnum
CREATE TYPE "SessionConfirmation" AS ENUM ('happened', 'no_show', 'problem', 'auto');

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'trust_safety';

-- AlterTable
ALTER TABLE "Report" ADD COLUMN     "path" "Path" NOT NULL DEFAULT 'school';

-- AlterTable
ALTER TABLE "Thread" ADD COLUMN     "path" "Path" NOT NULL DEFAULT 'school';

-- AlterTable
ALTER TABLE "TutoringSession" ADD COLUMN     "confirmation" "SessionConfirmation",
ADD COLUMN     "confirmedAt" TIMESTAMP(3),
ADD COLUMN     "path" "Path" NOT NULL DEFAULT 'school',
ADD COLUMN     "paymentRef" TEXT,
ADD COLUMN     "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'none',
ADD COLUMN     "payoutId" TEXT,
ADD COLUMN     "platformFeeCents" INTEGER,
ADD COLUMN     "priceCents" INTEGER,
ADD COLUMN     "rateCentsAtBooking" INTEGER,
ADD COLUMN     "serviceFeeCents" INTEGER;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "birthDate" DATE,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "region" TEXT,
ADD COLUMN     "timeZone" TEXT;

-- CreateTable
CREATE TABLE "PathProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "path" "Path" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PathProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IndependentTutorProfile" (
    "tutorId" TEXT NOT NULL,
    "baseRateCents" INTEGER,
    "idVerificationStatus" "IdVerificationStatus" NOT NULL DEFAULT 'pending',
    "idVerificationRef" TEXT,
    "payoutProvider" "PayoutProvider",
    "payoutAccountRef" TEXT,
    "payoutSchedule" "PayoutSchedule" NOT NULL DEFAULT 'weekly',
    "googleConnected" BOOLEAN NOT NULL DEFAULT false,
    "googleAccountEmail" TEXT,
    "googleTokenRef" TEXT,
    "addToCalendar" BOOLEAN NOT NULL DEFAULT true,
    "lobbyEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IndependentTutorProfile_pkey" PRIMARY KEY ("tutorId")
);

-- CreateTable
CREATE TABLE "IndependentTutorSubject" (
    "tutorId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "rateCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IndependentTutorSubject_pkey" PRIMARY KEY ("tutorId","subjectId")
);

-- CreateTable
CREATE TABLE "Payout" (
    "id" TEXT NOT NULL,
    "tutorId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'scheduled',
    "providerRef" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PathProfile_userId_role_path_key" ON "PathProfile"("userId", "role", "path");

-- CreateIndex
CREATE INDEX "Payout_tutorId_periodEnd_idx" ON "Payout"("tutorId", "periodEnd");

-- AddForeignKey
ALTER TABLE "PathProfile" ADD CONSTRAINT "PathProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IndependentTutorProfile" ADD CONSTRAINT "IndependentTutorProfile_tutorId_fkey" FOREIGN KEY ("tutorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IndependentTutorSubject" ADD CONSTRAINT "IndependentTutorSubject_tutorId_fkey" FOREIGN KEY ("tutorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IndependentTutorSubject" ADD CONSTRAINT "IndependentTutorSubject_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_tutorId_fkey" FOREIGN KEY ("tutorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TutoringSession" ADD CONSTRAINT "TutoringSession_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "Payout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: everyone onboarded before the two paths is on the school path.
INSERT INTO "PathProfile" ("id", "userId", "role", "path")
SELECT 'pp_' || u."id" || '_' || r::text, u."id", r, 'school'
FROM "User" u, unnest(u."roles") AS r
WHERE u."onboardedAt" IS NOT NULL AND r::text IN ('learner', 'tutor');
