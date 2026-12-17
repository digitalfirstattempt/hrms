-- Earning components are effective-dated and versioned like deduction components (T-2337 model).
-- A series groups the versions of one component; existing rows become version 1 of their own series and apply
-- from the start of time, so no payroll month changes.

-- AlterTable
ALTER TABLE "earning_components"
ADD COLUMN     "effectiveFrom" DATE NOT NULL DEFAULT '2000-01-01',
ADD COLUMN     "seriesId" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

UPDATE "earning_components" SET "seriesId" = "id";

ALTER TABLE "earning_components" ALTER COLUMN "seriesId" SET NOT NULL;
ALTER TABLE "earning_components" ALTER COLUMN "effectiveFrom" DROP DEFAULT;

-- DropIndex
DROP INDEX "earning_components_agencyId_name_key";

-- CreateIndex
CREATE UNIQUE INDEX "earning_components_agencyId_name_effectiveFrom_key" ON "earning_components"("agencyId", "name", "effectiveFrom") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "earning_components_seriesId_version_key" ON "earning_components"("seriesId", "version");
