-- AlterTable
ALTER TABLE "vendor_payout_liabilities" ADD COLUMN     "nettedAdjustmentId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payout_liabilities_nettedAdjustmentId_key" ON "vendor_payout_liabilities"("nettedAdjustmentId");

-- AddForeignKey
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_nettedAdjustmentId_fkey" FOREIGN KEY ("nettedAdjustmentId") REFERENCES "vendor_payout_adjustments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
