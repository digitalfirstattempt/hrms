-- CreateEnum
CREATE TYPE "VendorLiabilityReason" AS ENUM ('DROPOUT', 'REPLACED');

-- CreateEnum
CREATE TYPE "VendorLiabilityRule" AS ENUM ('PRO_RATA', 'FULL');

-- CreateEnum
CREATE TYPE "VendorLiabilityStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'LIABILITY_RECORDED';
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'LIABILITY_APPROVED';
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'LIABILITY_REJECTED';
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'CLAWBACK_RECOVERED';

-- CreateTable
CREATE TABLE "vendor_payout_liabilities" (
    "id" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "reason" "VendorLiabilityReason" NOT NULL,
    "rule" "VendorLiabilityRule" NOT NULL,
    "droppedOn" DATE NOT NULL,
    "daysServed" INTEGER NOT NULL,
    "periodDays" INTEGER NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "status" "VendorLiabilityStatus" NOT NULL DEFAULT 'PROPOSED',
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "adjustmentId" TEXT,
    "reducedPaise" INTEGER,
    "clawbackPaise" INTEGER,
    "recoveredAt" TIMESTAMP(3),
    "recoveredById" TEXT,
    "recoveryNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_payout_liabilities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payout_liabilities_adjustmentId_key" ON "vendor_payout_liabilities"("adjustmentId");

-- CreateIndex
CREATE INDEX "vendor_payout_liabilities_recordedById_idx" ON "vendor_payout_liabilities"("recordedById");

-- CreateIndex
CREATE INDEX "vendor_payout_liabilities_decidedById_idx" ON "vendor_payout_liabilities"("decidedById");

-- CreateIndex
CREATE INDEX "vendor_payout_liabilities_recoveredById_idx" ON "vendor_payout_liabilities"("recoveredById");

-- CreateIndex
CREATE INDEX "vendor_payout_liabilities_status_idx" ON "vendor_payout_liabilities"("status");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payout_liabilities_payoutId_key" ON "vendor_payout_liabilities"("payoutId") WHERE ("status" <> 'REJECTED');

-- AddForeignKey
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "vendor_payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_adjustmentId_fkey" FOREIGN KEY ("adjustmentId") REFERENCES "vendor_payout_adjustments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_recoveredById_fkey" FOREIGN KEY ("recoveredById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
