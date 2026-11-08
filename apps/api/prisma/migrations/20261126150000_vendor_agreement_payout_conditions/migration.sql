-- AlterTable
ALTER TABLE "vendor_commercial_agreements" ADD COLUMN     "minSeatDays" INTEGER,
ADD COLUMN     "requireClientPaid" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "vendor_payouts" ADD COLUMN     "needsClientPaid" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "seatEligibleOn" DATE;
