-- T-2303 (D-22303): an approved claw-back is taken off later payouts of the same vendor in parts and the balance is
-- carried forward. Additive: a new offset table; `nettedAdjustmentId` stays for the whole-netted rows of D-932, which
-- are backfilled below as one offset each with nothing left.

-- AlterEnum
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'CLAWBACK_OFFSET';

-- CreateTable
CREATE TABLE "vendor_payout_liability_offsets" (
    "id" TEXT NOT NULL,
    "liabilityId" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "adjustmentId" TEXT NOT NULL,
    "offsetPaise" INTEGER NOT NULL,
    "balanceAfterPaise" INTEGER NOT NULL,
    "byId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_payout_liability_offsets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payout_liability_offsets_adjustmentId_key" ON "vendor_payout_liability_offsets"("adjustmentId");

-- CreateIndex
CREATE INDEX "vendor_payout_liability_offsets_liabilityId_createdAt_idx" ON "vendor_payout_liability_offsets"("liabilityId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_payout_liability_offsets_payoutId_idx" ON "vendor_payout_liability_offsets"("payoutId");

-- CreateIndex
CREATE INDEX "vendor_payout_liability_offsets_byId_idx" ON "vendor_payout_liability_offsets"("byId");

-- AddForeignKey
ALTER TABLE "vendor_payout_liability_offsets" ADD CONSTRAINT "vendor_payout_liability_offsets_liabilityId_fkey" FOREIGN KEY ("liabilityId") REFERENCES "vendor_payout_liabilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_liability_offsets" ADD CONSTRAINT "vendor_payout_liability_offsets_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "vendor_payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_liability_offsets" ADD CONSTRAINT "vendor_payout_liability_offsets_adjustmentId_fkey" FOREIGN KEY ("adjustmentId") REFERENCES "vendor_payout_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_liability_offsets" ADD CONSTRAINT "vendor_payout_liability_offsets_byId_fkey" FOREIGN KEY ("byId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Money in integer paise: a step takes something and leaves nothing negative.
ALTER TABLE "vendor_payout_liability_offsets" ADD CONSTRAINT "vendor_payout_liability_offsets_amounts" CHECK ("offsetPaise" > 0 AND "balanceAfterPaise" >= 0);

-- Backfill: each claw-back netted whole under D-932 is one step that cleared it.
INSERT INTO "vendor_payout_liability_offsets" ("id", "liabilityId", "payoutId", "adjustmentId", "offsetPaise", "balanceAfterPaise", "byId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, l."id", a."payoutId", a."id", -a."amountPaise", 0,
       COALESCE(l."recoveredById", l."decidedById", l."recordedById"), COALESCE(l."recoveredAt", a."createdAt"), CURRENT_TIMESTAMP
FROM "vendor_payout_liabilities" l
JOIN "vendor_payout_adjustments" a ON a."id" = l."nettedAdjustmentId"
WHERE a."amountPaise" < 0;
