-- CreateEnum
CREATE TYPE "RequirementPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "description" TEXT,
ADD COLUMN     "feePaise" INTEGER,
ADD COLUMN     "location" TEXT,
ADD COLUMN     "priority" "RequirementPriority" NOT NULL DEFAULT 'MEDIUM';

-- CreateIndex
CREATE INDEX "requirements_priority_idx" ON "requirements"("priority");

-- CreateIndex
CREATE INDEX "requirements_location_idx" ON "requirements"("location");

-- A per-requirement fee is never negative (T-206, D-012). Null means the client's fee applies. The API DTO checks it first.
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_fee_paise_non_negative" CHECK ("feePaise" >= 0);
