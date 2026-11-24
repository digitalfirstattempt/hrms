-- T-2337 (D-22337): deduction components are effective-dated and versioned like the payroll cycle policy.
-- A series groups the versions of one component; existing rows become version 1 of their own series and apply
-- from the start of time, so no payroll month changes.

-- AlterTable
ALTER TABLE "deduction_components"
ADD COLUMN     "appliesToDepartments" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "effectiveFrom" DATE NOT NULL DEFAULT '2000-01-01',
ADD COLUMN     "seriesId" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

UPDATE "deduction_components" SET "seriesId" = "id";

ALTER TABLE "deduction_components" ALTER COLUMN "seriesId" SET NOT NULL;
ALTER TABLE "deduction_components" ALTER COLUMN "effectiveFrom" DROP DEFAULT;

-- DropIndex
DROP INDEX "deduction_components_agencyId_name_key";

-- CreateIndex
CREATE UNIQUE INDEX "deduction_components_agencyId_name_effectiveFrom_key" ON "deduction_components"("agencyId", "name", "effectiveFrom") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "deduction_components_seriesId_version_key" ON "deduction_components"("seriesId", "version");
