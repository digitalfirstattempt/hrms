-- CreateEnum
CREATE TYPE "EarningKind" AS ENUM ('PERCENT_OF_GROSS', 'FLAT_PAISE');

-- CreateEnum
CREATE TYPE "EarningComponentAction" AS ENUM ('CREATED', 'UPDATED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "earningsPaise" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "earning_components" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "EarningKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "capPaise" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "earning_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "earning_component_changes" (
    "id" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "action" "EarningComponentAction" NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "earning_component_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_earnings" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "EarningKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "capPaise" INTEGER,
    "amountPaise" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_earnings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "earning_components_createdById_idx" ON "earning_components"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "earning_components_name_key" ON "earning_components"("name") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "earning_component_changes_componentId_createdAt_idx" ON "earning_component_changes"("componentId", "createdAt");

-- CreateIndex
CREATE INDEX "earning_component_changes_changedById_idx" ON "earning_component_changes"("changedById");

-- CreateIndex
CREATE INDEX "payslip_earnings_payslipId_idx" ON "payslip_earnings"("payslipId");

-- CreateIndex
CREATE INDEX "payslip_earnings_componentId_idx" ON "payslip_earnings"("componentId");

-- AddForeignKey
ALTER TABLE "earning_components" ADD CONSTRAINT "earning_components_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "earning_component_changes" ADD CONSTRAINT "earning_component_changes_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "earning_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "earning_component_changes" ADD CONSTRAINT "earning_component_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_earnings" ADD CONSTRAINT "payslip_earnings_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_earnings" ADD CONSTRAINT "payslip_earnings_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "earning_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Money checks (T-750, D-083): same as the deduction components. A payslip's deductions are held to gross plus
-- earnings now (replaces the T-505 check that held them to gross), and an earning line is never zero.
ALTER TABLE "earning_components" ADD CONSTRAINT "earning_components_value_valid" CHECK (
  ("kind" = 'PERCENT_OF_GROSS' AND "value" BETWEEN 1 AND 10000) OR ("kind" = 'FLAT_PAISE' AND "value" > 0)
);
ALTER TABLE "earning_components" ADD CONSTRAINT "earning_components_cap_valid" CHECK (
  "capPaise" IS NULL OR ("capPaise" > 0 AND "kind" = 'PERCENT_OF_GROSS')
);
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_earnings_not_negative" CHECK ("earningsPaise" >= 0);
ALTER TABLE "payslips" DROP CONSTRAINT "payslips_deductions_within_gross";
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_deductions_within_earnings" CHECK ("deductionsPaise" >= 0 AND "deductionsPaise" <= "grossPaise" + "earningsPaise");
ALTER TABLE "payslip_earnings" ADD CONSTRAINT "payslip_earnings_amount_positive" CHECK ("amountPaise" > 0);
