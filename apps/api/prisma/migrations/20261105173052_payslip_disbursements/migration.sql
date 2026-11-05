-- CreateEnum
CREATE TYPE "DisbursementState" AS ENUM ('PENDING', 'PART_PAID', 'PAID');

-- CreateEnum
CREATE TYPE "DisbursementStatus" AS ENUM ('PAID', 'FAILED', 'REVERSED');

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "disbursedPaise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "disbursementState" "DisbursementState" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "failedDisbursements" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reversedDisbursements" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "payslip_disbursements" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "status" "DisbursementStatus" NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "paidOn" DATE NOT NULL,
    "failureReason" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reverseReason" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_disbursements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_disbursement_events" (
    "id" TEXT NOT NULL,
    "disbursementId" TEXT NOT NULL,
    "toStatus" "DisbursementStatus" NOT NULL,
    "note" TEXT,
    "byId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_disbursement_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payslip_disbursements_payslipId_idx" ON "payslip_disbursements"("payslipId");

-- CreateIndex
CREATE INDEX "payslip_disbursements_recordedById_idx" ON "payslip_disbursements"("recordedById");

-- CreateIndex
CREATE INDEX "payslip_disbursements_reversedById_idx" ON "payslip_disbursements"("reversedById");

-- CreateIndex
CREATE INDEX "payslip_disbursements_reference_idx" ON "payslip_disbursements"("reference");

-- CreateIndex
CREATE INDEX "payslip_disbursement_events_disbursementId_idx" ON "payslip_disbursement_events"("disbursementId");

-- CreateIndex
CREATE INDEX "payslip_disbursement_events_byId_idx" ON "payslip_disbursement_events"("byId");

-- CreateIndex
CREATE INDEX "payslip_disbursement_events_createdAt_idx" ON "payslip_disbursement_events"("createdAt");

-- CreateIndex
CREATE INDEX "payslips_disbursementState_idx" ON "payslips"("disbursementState");

-- AddForeignKey
ALTER TABLE "payslip_disbursements" ADD CONSTRAINT "payslip_disbursements_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_disbursements" ADD CONSTRAINT "payslip_disbursements_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_disbursements" ADD CONSTRAINT "payslip_disbursements_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_disbursement_events" ADD CONSTRAINT "payslip_disbursement_events_disbursementId_fkey" FOREIGN KEY ("disbursementId") REFERENCES "payslip_disbursements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_disbursement_events" ADD CONSTRAINT "payslip_disbursement_events_byId_fkey" FOREIGN KEY ("byId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
