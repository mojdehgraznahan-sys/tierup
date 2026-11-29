-- AlterTable
ALTER TABLE "TutoringSession" ADD COLUMN     "holdExpiresAt" TIMESTAMP(3),
ADD COLUMN     "payToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "TutoringSession_payToken_key" ON "TutoringSession"("payToken");
