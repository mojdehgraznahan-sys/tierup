-- Offerings (handoff 2026-12-02): every independent tutor can volunteer, and/or tutor for pay, paid directly
-- between families and/or through TierUp with Stripe. Replaces the one-mode-per-tutor model.

-- CreateEnum
CREATE TYPE "SessionType" AS ENUM ('free_school', 'volunteer', 'paid');
CREATE TYPE "PayMethod" AS ENUM ('none', 'stripe', 'direct');
CREATE TYPE "FeeStatus" AS ENUM ('none', 'pending', 'paid', 'refunded');
CREATE TYPE "RequestWants" AS ENUM ('free', 'paid', 'either');

-- HelpRequest: what the learner asks for.
ALTER TABLE "HelpRequest" ADD COLUMN "wants" "RequestWants" NOT NULL DEFAULT 'either';

-- IndependentTutorProfile: the offering flags. Added first, so the backfill can read the old mode.
ALTER TABLE "IndependentTutorProfile"
  ADD COLUMN "volunteerOn" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "paidOn" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "payDirectOn" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "payStripeOn" BOOLEAN NOT NULL DEFAULT false;

-- Backfill (FEATURE_SPEC §7):
--   volunteers stay volunteers (the defaults);
--   tutors paid through Stripe keep exactly that: paid, Stripe on, direct off, volunteering off;
--   a volunteer who had asked to go paid keeps volunteering and gets paid with Stripe once it's ready.
UPDATE "IndependentTutorProfile"
  SET "volunteerOn" = false, "paidOn" = true, "payStripeOn" = true, "payDirectOn" = false
  WHERE "mode" = 'paid';
UPDATE "IndependentTutorProfile"
  SET "volunteerOn" = true, "paidOn" = true, "payStripeOn" = true, "payDirectOn" = false
  WHERE "mode" = 'volunteer' AND "paidRequestedAt" IS NOT NULL;

ALTER TABLE "IndependentTutorProfile"
  DROP COLUMN "mode",
  DROP COLUMN "modeChangedAt",
  DROP COLUMN "paidRequestedAt";

-- FEATURE_SPEC §8 rule 4, also in the database: at least one offering, and a way to get paid when paid is on.
ALTER TABLE "IndependentTutorProfile"
  ADD CONSTRAINT "IndependentTutorProfile_offering_check" CHECK ("volunteerOn" OR "paidOn"),
  ADD CONSTRAINT "IndependentTutorProfile_payway_check" CHECK (NOT "paidOn" OR "payDirectOn" OR "payStripeOn");

-- TutoringSession: sessionType + payMethod replace pricingMode, plus the direct-payment booking fee.
ALTER TABLE "TutoringSession"
  ADD COLUMN "sessionType" "SessionType" NOT NULL DEFAULT 'free_school',
  ADD COLUMN "payMethod" "PayMethod" NOT NULL DEFAULT 'none',
  ADD COLUMN "bookingFeeCents" INTEGER,
  ADD COLUMN "bookingFeeRef" TEXT,
  ADD COLUMN "bookingFeeStatus" "FeeStatus" NOT NULL DEFAULT 'none',
  ADD COLUMN "directAckAt" TIMESTAMP(3),
  ADD COLUMN "directAckBy" TEXT;

UPDATE "TutoringSession" SET "sessionType" = 'paid', "payMethod" = 'stripe' WHERE "pricingMode" = 'paid';
UPDATE "TutoringSession" SET "sessionType" = 'volunteer' WHERE "pricingMode" = 'volunteer';

ALTER TABLE "TutoringSession" DROP COLUMN "pricingMode";

DROP TYPE "PricingMode";
DROP TYPE "TeachingMode";

-- Direct-payment instructions (encrypted) and the log of every read.
CREATE TABLE "DirectPayInstructions" (
    "tutorId" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "setBy" TEXT NOT NULL,
    "setByEmail" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "DirectPayInstructions_pkey" PRIMARY KEY ("tutorId")
);

CREATE TABLE "PayInstructionsRead" (
    "id" TEXT NOT NULL,
    "tutorId" TEXT NOT NULL,
    "sessionId" TEXT,
    "reader" TEXT NOT NULL,
    "readerRef" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayInstructionsRead_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PayInstructionsRead_tutorId_at_idx" ON "PayInstructionsRead"("tutorId", "at");

ALTER TABLE "DirectPayInstructions" ADD CONSTRAINT "DirectPayInstructions_tutorId_fkey" FOREIGN KEY ("tutorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
