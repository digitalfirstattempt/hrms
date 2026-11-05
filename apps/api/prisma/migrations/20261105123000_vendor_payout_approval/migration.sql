-- AlterEnum
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'APPROVED';
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'APPROVAL_REVOKED';
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'HELD';
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'RELEASED';

-- AlterTable
ALTER TABLE "vendor_payouts" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "heldAt" TIMESTAMP(3),
ADD COLUMN     "heldById" TEXT,
ADD COLUMN     "holdReason" TEXT;

-- CreateIndex
CREATE INDEX "vendor_payouts_approvedById_idx" ON "vendor_payouts"("approvedById");

-- CreateIndex
CREATE INDEX "vendor_payouts_heldById_idx" ON "vendor_payouts"("heldById");

-- AddForeignKey
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_heldById_fkey" FOREIGN KEY ("heldById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- An approval is both set or both null; a hold is all three or none, and a payout is never approved and held at once (T-850, D-325).
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_approval_complete" CHECK (("approvedAt" IS NULL) = ("approvedById" IS NULL));
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_hold_complete" CHECK (("heldAt" IS NULL) = ("heldById" IS NULL) AND ("heldAt" IS NULL) = ("holdReason" IS NULL));
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_not_approved_and_held" CHECK ("approvedAt" IS NULL OR "heldAt" IS NULL);
