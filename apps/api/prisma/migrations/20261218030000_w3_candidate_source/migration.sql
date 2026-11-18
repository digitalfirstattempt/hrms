-- CreateEnum
CREATE TYPE "CandidateSource" AS ENUM ('PORTAL', 'REFERRAL', 'VENDOR', 'WALK_IN', 'WEBSITE', 'OTHER');

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "source" "CandidateSource";

-- CreateIndex
CREATE INDEX "candidates_source_idx" ON "candidates"("source");

-- CreateIndex
CREATE INDEX "candidates_gender_idx" ON "candidates"("gender");

-- CreateIndex
CREATE INDEX "candidates_dateOfBirth_idx" ON "candidates"("dateOfBirth");

-- A candidate a vendor sent is a vendor candidate (T-2056, D-2121); the rest stay not recorded.
UPDATE "candidates" SET "source" = 'VENDOR' WHERE "vendorId" IS NOT NULL;
