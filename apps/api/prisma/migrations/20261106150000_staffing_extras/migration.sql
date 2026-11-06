-- CreateEnum
CREATE TYPE "StaffingExtraKind" AS ENUM ('OVERTIME', 'INCENTIVE', 'REIMBURSEMENT');

-- CreateEnum
CREATE TYPE "StaffingExtraTreatment" AS ENUM ('PASS_THROUGH', 'MARKUP');

-- CreateEnum
CREATE TYPE "StaffingExtraStatus" AS ENUM ('PENDING', 'CLIENT_APPROVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StaffingExtraAction" AS ENUM ('RECORDED', 'CLIENT_APPROVED', 'CANCELLED', 'BILLED', 'RELEASED');

-- AlterEnum
ALTER TYPE "InvoiceLineKind" ADD VALUE 'STAFFING_EXTRA';

-- AlterTable
ALTER TABLE "invoice_lines" ADD COLUMN     "costPaise" INTEGER,
ADD COLUMN     "markupBasisPoints" INTEGER;

-- CreateTable
CREATE TABLE "staffing_extras" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "kind" "StaffingExtraKind" NOT NULL,
    "description" TEXT NOT NULL,
    "employeeId" TEXT,
    "costPaise" INTEGER NOT NULL,
    "treatment" "StaffingExtraTreatment" NOT NULL,
    "markupBasisPoints" INTEGER,
    "status" "StaffingExtraStatus" NOT NULL DEFAULT 'PENDING',
    "approverName" TEXT,
    "approvedOn" DATE,
    "approvalNote" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "invoiceId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staffing_extras_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staffing_extra_changes" (
    "id" TEXT NOT NULL,
    "extraId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "action" "StaffingExtraAction" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staffing_extra_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staffing_extras_clientId_month_status_idx" ON "staffing_extras"("clientId", "month", "status");

-- CreateIndex
CREATE INDEX "staffing_extras_invoiceId_idx" ON "staffing_extras"("invoiceId");

-- CreateIndex
CREATE INDEX "staffing_extras_employeeId_idx" ON "staffing_extras"("employeeId");

-- CreateIndex
CREATE INDEX "staffing_extras_createdById_idx" ON "staffing_extras"("createdById");

-- CreateIndex
CREATE INDEX "staffing_extras_approvedById_idx" ON "staffing_extras"("approvedById");

-- CreateIndex
CREATE INDEX "staffing_extras_cancelledById_idx" ON "staffing_extras"("cancelledById");

-- CreateIndex
CREATE INDEX "staffing_extra_changes_extraId_createdAt_idx" ON "staffing_extra_changes"("extraId", "createdAt");

-- CreateIndex
CREATE INDEX "staffing_extra_changes_clientId_createdAt_idx" ON "staffing_extra_changes"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "staffing_extra_changes_changedById_idx" ON "staffing_extra_changes"("changedById");

-- AddForeignKey
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_extra_changes" ADD CONSTRAINT "staffing_extra_changes_extraId_fkey" FOREIGN KEY ("extraId") REFERENCES "staffing_extras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_extra_changes" ADD CONSTRAINT "staffing_extra_changes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_extra_changes" ADD CONSTRAINT "staffing_extra_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An amount is positive; a markup is set exactly for MARKUP, 0.01% to 100%; the work month is a first of the month (T-906, D-388).
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_cost_positive" CHECK ("costPaise" > 0);
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_markup_shape" CHECK (
  ("treatment" = 'MARKUP' AND "markupBasisPoints" BETWEEN 1 AND 10000)
  OR ("treatment" = 'PASS_THROUGH' AND "markupBasisPoints" IS NULL)
);
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_month_first" CHECK (EXTRACT(DAY FROM "month") = 1);

-- Approved means named, dated and noted; cancelled means who, when and why; only an approved amount is billed (D-387).
ALTER TABLE "staffing_extras" ADD CONSTRAINT "staffing_extras_status_shape" CHECK (
  ("status" = 'PENDING' AND "approvedAt" IS NULL AND "cancelledAt" IS NULL AND "invoiceId" IS NULL)
  OR ("status" = 'CLIENT_APPROVED' AND "approverName" IS NOT NULL AND "approvedOn" IS NOT NULL AND "approvalNote" IS NOT NULL
      AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND "cancelReason" IS NOT NULL AND "invoiceId" IS NULL)
);

-- A STAFFING_EXTRA line keeps the cost and markup it was billed at; no other line has them (D-388).
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_extra_shape" CHECK (
  ("lineKind" = 'STAFFING_EXTRA' AND "costPaise" IS NOT NULL AND "costPaise" > 0 AND "markupBasisPoints" IS NOT NULL AND "markupBasisPoints" BETWEEN 0 AND 10000)
  OR ("lineKind" IS DISTINCT FROM 'STAFFING_EXTRA' AND "costPaise" IS NULL AND "markupBasisPoints" IS NULL)
);
