-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "failure" TEXT,
ADD COLUMN     "feeCents" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "TutoringSession" ADD COLUMN     "transferRef" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Payout_tutorId_periodEnd_key" ON "Payout"("tutorId", "periodEnd");
