/*
  Warnings:

  - You are about to drop the column `preferredSpace` on the `User` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "User" DROP COLUMN "preferredSpace",
ADD COLUMN     "schoolSpaces" TEXT[] DEFAULT ARRAY[]::TEXT[];
