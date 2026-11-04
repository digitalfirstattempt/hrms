-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'PART_PAID';
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'PART_REVERSED';
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'ADJUSTED';

-- AlterTable
ALTER TABLE "vendor_payouts" ADD COLUMN     "adjustmentPaise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "paidPaise" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "vendor_payout_payments" (
    "id" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "tdsPaise" INTEGER NOT NULL DEFAULT 0,
    "paidOn" DATE NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT,
    "vendorInvoiceNo" TEXT,
    "paidById" TEXT NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversalReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_payout_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_payout_adjustments" (
    "id" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "byId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_payout_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_payout_payments_payoutId_createdAt_idx" ON "vendor_payout_payments"("payoutId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_payout_payments_paidById_idx" ON "vendor_payout_payments"("paidById");

-- CreateIndex
CREATE INDEX "vendor_payout_payments_reversedById_idx" ON "vendor_payout_payments"("reversedById");

-- CreateIndex
CREATE INDEX "vendor_payout_payments_reference_idx" ON "vendor_payout_payments"("reference");

-- CreateIndex
CREATE INDEX "vendor_payout_adjustments_payoutId_createdAt_idx" ON "vendor_payout_adjustments"("payoutId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_payout_adjustments_byId_idx" ON "vendor_payout_adjustments"("byId");

-- AddForeignKey
ALTER TABLE "vendor_payout_payments" ADD CONSTRAINT "vendor_payout_payments_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "vendor_payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_payments" ADD CONSTRAINT "vendor_payout_payments_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_payments" ADD CONSTRAINT "vendor_payout_payments_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_adjustments" ADD CONSTRAINT "vendor_payout_adjustments_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "vendor_payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payout_adjustments" ADD CONSTRAINT "vendor_payout_adjustments_byId_fkey" FOREIGN KEY ("byId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: every payout paid so far becomes one payment for its whole amount (T-852, D-255).
INSERT INTO "vendor_payout_payments" ("id", "payoutId", "amountPaise", "tdsPaise", "paidOn", "method", "reference", "vendorInvoiceNo", "paidById", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, "id", "amountPaise", "tdsPaise", "paidOn", "method", "reference", "vendorInvoiceNo", "paidById", "updatedAt", "updatedAt"
FROM "vendor_payouts" WHERE "status" = 'PAID';

UPDATE "vendor_payouts" SET "paidPaise" = "amountPaise" WHERE "status" = 'PAID';

-- What is owed is the amount plus adjustments, never negative; payments never pass it; a paid payout is paid in
-- full and a cancelled one has no payment in force.
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_owed_range" CHECK ("amountPaise" + "adjustmentPaise" >= 0);
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_paid_range" CHECK ("paidPaise" >= 0 AND "paidPaise" <= "amountPaise" + "adjustmentPaise");
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_paid_in_full" CHECK ("status" <> 'PAID' OR "paidPaise" = "amountPaise" + "adjustmentPaise");
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_cancelled_unpaid" CHECK ("status" <> 'CANCELLED' OR "paidPaise" = 0);

-- The TDS summary of a paid payout is within what it owes, not only the original amount.
ALTER TABLE "vendor_payouts" DROP CONSTRAINT "vendor_payouts_payment_complete";
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_payment_complete" CHECK (
  (
    "status" = 'PAID'
    AND "paidOn" IS NOT NULL
    AND "method" IS NOT NULL
    AND "paidById" IS NOT NULL
    AND "tdsPaise" IS NOT NULL
    AND "tdsPaise" BETWEEN 0 AND "amountPaise" + "adjustmentPaise"
  )
  OR (
    "status" <> 'PAID'
    AND "paidOn" IS NULL
    AND "method" IS NULL
    AND "reference" IS NULL
    AND "tdsPaise" IS NULL
    AND "vendorInvoiceNo" IS NULL
    AND "paidById" IS NULL
  )
);

ALTER TABLE "vendor_payout_payments" ADD CONSTRAINT "vendor_payout_payments_amount" CHECK ("amountPaise" > 0 AND "tdsPaise" >= 0 AND "tdsPaise" <= "amountPaise");
-- A reversal sets all three columns or none.
ALTER TABLE "vendor_payout_payments" ADD CONSTRAINT "vendor_payout_payments_reversal" CHECK (
  ("reversedAt" IS NULL AND "reversedById" IS NULL AND "reversalReason" IS NULL)
  OR ("reversedAt" IS NOT NULL AND "reversedById" IS NOT NULL AND "reversalReason" IS NOT NULL)
);
ALTER TABLE "vendor_payout_adjustments" ADD CONSTRAINT "vendor_payout_adjustments_amount" CHECK ("amountPaise" <> 0 AND btrim("reason") <> '');

