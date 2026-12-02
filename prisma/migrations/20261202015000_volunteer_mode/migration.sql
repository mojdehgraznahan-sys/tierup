-- CreateEnum
CREATE TYPE "TeachingMode" AS ENUM ('paid', 'volunteer');

-- CreateEnum
CREATE TYPE "PricingMode" AS ENUM ('free_school', 'paid', 'volunteer');

-- CreateEnum
CREATE TYPE "VolunteerHourSource" AS ENUM ('learner_confirmed', 'auto_attendance', 'trust_safety');

-- PayPal was never offered in the UI; stop loudly if any row uses it anyway.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "IndependentTutorProfile" WHERE "payoutProvider" = 'paypal') THEN
    RAISE EXCEPTION 'A tutor has payoutProvider = paypal; move them to stripe_bank before this migration';
  END IF;
END $$;

-- AlterEnum
BEGIN;
CREATE TYPE "PayoutProvider_new" AS ENUM ('stripe_bank', 'debit_instant');
ALTER TABLE "IndependentTutorProfile" ALTER COLUMN "payoutProvider" TYPE "PayoutProvider_new" USING ("payoutProvider"::text::"PayoutProvider_new");
ALTER TYPE "PayoutProvider" RENAME TO "PayoutProvider_old";
ALTER TYPE "PayoutProvider_new" RENAME TO "PayoutProvider";
DROP TYPE "public"."PayoutProvider_old";
COMMIT;

-- AlterTable
ALTER TABLE "IndependentTutorProfile" ADD COLUMN     "mode" "TeachingMode" NOT NULL DEFAULT 'paid',
ADD COLUMN     "modeChangedAt" TIMESTAMP(3),
ADD COLUMN     "paidRequestedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "TutoringSession" ADD COLUMN     "caseDecidedAt" TIMESTAMP(3),
ADD COLUMN     "pricingMode" "PricingMode" NOT NULL DEFAULT 'free_school';

-- CreateTable
CREATE TABLE "VolunteerHourEntry" (
    "id" TEXT NOT NULL,
    "tutorId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "source" "VolunteerHourSource" NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VolunteerHourEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VolunteerLogExport" (
    "id" TEXT NOT NULL,
    "tutorId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "totalMinutes" INTEGER NOT NULL,
    "sessionCount" INTEGER NOT NULL,
    "verifyCode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VolunteerLogExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VolunteerHourEntry_sessionId_key" ON "VolunteerHourEntry"("sessionId");

-- CreateIndex
CREATE INDEX "VolunteerHourEntry_tutorId_confirmedAt_idx" ON "VolunteerHourEntry"("tutorId", "confirmedAt");

-- CreateIndex
CREATE UNIQUE INDEX "VolunteerLogExport_verifyCode_key" ON "VolunteerLogExport"("verifyCode");

-- CreateIndex
CREATE INDEX "VolunteerLogExport_tutorId_createdAt_idx" ON "VolunteerLogExport"("tutorId", "createdAt");

-- AddForeignKey
ALTER TABLE "VolunteerHourEntry" ADD CONSTRAINT "VolunteerHourEntry_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TutoringSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VolunteerHourEntry" ADD CONSTRAINT "VolunteerHourEntry_tutorId_fkey" FOREIGN KEY ("tutorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VolunteerLogExport" ADD CONSTRAINT "VolunteerLogExport_tutorId_fkey" FOREIGN KEY ("tutorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: every independent tutor so far teaches for pay (the column default already does this),
-- and every independent session so far was priced. School sessions keep "free_school".
UPDATE "IndependentTutorProfile" SET "mode" = 'paid';
UPDATE "TutoringSession" SET "pricingMode" = 'paid' WHERE "path" = 'independent';
