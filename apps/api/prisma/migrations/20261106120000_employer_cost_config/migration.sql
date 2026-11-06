-- CreateEnum
CREATE TYPE "EmployerCostCategory" AS ENUM ('EMPLOYER_PF', 'EMPLOYER_ESIC', 'GRATUITY', 'INSURANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "WageCeilingRule" AS ENUM ('CAP_BASE', 'EXEMPT_ABOVE');

-- CreateEnum
CREATE TYPE "EmployerCostRounding" AS ENUM ('PAISE_HALF_UP', 'RUPEE_NEAREST', 'RUPEE_UP', 'RUPEE_DOWN');

-- AlterEnum
ALTER TYPE "EmployerContributionComponentAction" ADD VALUE 'REVISED';

-- DropIndex
DROP INDEX "employer_contribution_components_name_key";

-- AlterTable
ALTER TABLE "employer_contribution_components" ADD COLUMN     "appliesToEmployeeTypes" "EmployeeType"[] DEFAULT ARRAY[]::"EmployeeType"[],
ADD COLUMN     "category" "EmployerCostCategory" NOT NULL DEFAULT 'OTHER',
ADD COLUMN     "ceilingRule" "WageCeilingRule" NOT NULL DEFAULT 'CAP_BASE',
ADD COLUMN     "effectiveFrom" DATE NOT NULL DEFAULT '2000-01-01'::date,
ADD COLUMN     "effectiveTo" DATE,
ADD COLUMN     "rounding" "EmployerCostRounding" NOT NULL DEFAULT 'PAISE_HALF_UP',
ADD COLUMN     "wageCeilingPaise" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "employer_contribution_components_name_effectiveFrom_key" ON "employer_contribution_components"("name", "effectiveFrom") WHERE ("archivedAt" IS NULL);


-- A version ends on or after the day it starts; a wage ceiling is above 0 (T-900, D-357).
ALTER TABLE "employer_contribution_components"
  ADD CONSTRAINT "employer_contribution_components_effective_chk" CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom"),
  ADD CONSTRAINT "employer_contribution_components_ceiling_chk" CHECK ("wageCeilingPaise" IS NULL OR "wageCeilingPaise" > 0);
