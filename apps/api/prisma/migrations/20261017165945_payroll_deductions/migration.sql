-- CreateEnum
CREATE TYPE "DeductionKind" AS ENUM ('PERCENT_OF_GROSS', 'FLAT_PAISE');

-- CreateEnum
CREATE TYPE "DeductionComponentAction" AS ENUM ('CREATED', 'UPDATED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "deductionsPaise" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "deduction_components" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "DeductionKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "capPaise" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deduction_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deduction_component_changes" (
    "id" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "action" "DeductionComponentAction" NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deduction_component_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_deductions" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "DeductionKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "capPaise" INTEGER,
    "amountPaise" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_deductions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "deduction_components_createdById_idx" ON "deduction_components"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "deduction_components_name_key" ON "deduction_components"("name") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "deduction_component_changes_componentId_createdAt_idx" ON "deduction_component_changes"("componentId", "createdAt");

-- CreateIndex
CREATE INDEX "deduction_component_changes_changedById_idx" ON "deduction_component_changes"("changedById");

-- CreateIndex
CREATE INDEX "payslip_deductions_payslipId_idx" ON "payslip_deductions"("payslipId");

-- CreateIndex
CREATE INDEX "payslip_deductions_componentId_idx" ON "payslip_deductions"("componentId");

-- AddForeignKey
ALTER TABLE "deduction_components" ADD CONSTRAINT "deduction_components_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deduction_component_changes" ADD CONSTRAINT "deduction_component_changes_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "deduction_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deduction_component_changes" ADD CONSTRAINT "deduction_component_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_deductions" ADD CONSTRAINT "payslip_deductions_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_deductions" ADD CONSTRAINT "payslip_deductions_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "deduction_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Money checks (T-505, D-077): a percentage is 1 to 10000 basis points, a flat amount is above zero, a cap is above zero and
-- only on a percentage; a payslip never takes off more than its gross, and a snapshot line is never zero.
ALTER TABLE "deduction_components" ADD CONSTRAINT "deduction_components_value_valid" CHECK (
  ("kind" = 'PERCENT_OF_GROSS' AND "value" BETWEEN 1 AND 10000) OR ("kind" = 'FLAT_PAISE' AND "value" > 0)
);
ALTER TABLE "deduction_components" ADD CONSTRAINT "deduction_components_cap_valid" CHECK (
  "capPaise" IS NULL OR ("capPaise" > 0 AND "kind" = 'PERCENT_OF_GROSS')
);
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_deductions_within_gross" CHECK ("deductionsPaise" >= 0 AND "deductionsPaise" <= "grossPaise");
ALTER TABLE "payslip_deductions" ADD CONSTRAINT "payslip_deductions_amount_positive" CHECK ("amountPaise" > 0);
