-- CreateEnum
CREATE TYPE "EmployerContributionKind" AS ENUM ('PERCENT_OF_GROSS', 'FLAT_PAISE');

-- CreateEnum
CREATE TYPE "EmployerContributionComponentAction" AS ENUM ('CREATED', 'UPDATED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "employerContributionsPaise" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "employer_contribution_components" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "EmployerContributionKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "capPaise" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employer_contribution_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employer_contribution_component_changes" (
    "id" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "action" "EmployerContributionComponentAction" NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employer_contribution_component_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_employer_contributions" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "EmployerContributionKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "capPaise" INTEGER,
    "amountPaise" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_employer_contributions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employer_contribution_components_createdById_idx" ON "employer_contribution_components"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "employer_contribution_components_name_key" ON "employer_contribution_components"("name") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "employer_contribution_component_changes_componentId_created_idx" ON "employer_contribution_component_changes"("componentId", "createdAt");

-- CreateIndex
CREATE INDEX "employer_contribution_component_changes_changedById_idx" ON "employer_contribution_component_changes"("changedById");

-- CreateIndex
CREATE INDEX "payslip_employer_contributions_payslipId_idx" ON "payslip_employer_contributions"("payslipId");

-- CreateIndex
CREATE INDEX "payslip_employer_contributions_componentId_idx" ON "payslip_employer_contributions"("componentId");

-- AddForeignKey
ALTER TABLE "employer_contribution_components" ADD CONSTRAINT "employer_contribution_components_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_contribution_component_changes" ADD CONSTRAINT "employer_contribution_component_changes_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "employer_contribution_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_contribution_component_changes" ADD CONSTRAINT "employer_contribution_component_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_employer_contributions" ADD CONSTRAINT "payslip_employer_contributions_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_employer_contributions" ADD CONSTRAINT "payslip_employer_contributions_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "employer_contribution_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Money checks (T-754, D-084): same as the earning components. A contribution line is never zero, and the payslip's
-- employer total is never negative. It is not part of the net-pay checks: the agency pays it, not the employee.
ALTER TABLE "employer_contribution_components" ADD CONSTRAINT "employer_contribution_components_value_valid" CHECK (
  ("kind" = 'PERCENT_OF_GROSS' AND "value" BETWEEN 1 AND 10000) OR ("kind" = 'FLAT_PAISE' AND "value" > 0)
);
ALTER TABLE "employer_contribution_components" ADD CONSTRAINT "employer_contribution_components_cap_valid" CHECK (
  "capPaise" IS NULL OR ("capPaise" > 0 AND "kind" = 'PERCENT_OF_GROSS')
);
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employer_contributions_not_negative" CHECK ("employerContributionsPaise" >= 0);
ALTER TABLE "payslip_employer_contributions" ADD CONSTRAINT "payslip_employer_contributions_amount_positive" CHECK ("amountPaise" > 0);
