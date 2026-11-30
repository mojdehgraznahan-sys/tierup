-- AlterTable
ALTER TABLE "TutoringSession" ADD COLUMN     "confirmNudges" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "refundedCents" INTEGER NOT NULL DEFAULT 0;
