-- T-1141 (D-903): a per-seat cap on open submissions, set by the vendor's main login. Additive.
-- AlterEnum
ALTER TYPE "VendorSeatEventKind" ADD VALUE 'CAP_CHANGED';

-- AlterTable
ALTER TABLE "vendor_users" ADD COLUMN "maxOpenSubmissions" INTEGER;

-- A cap is a positive whole number; only a seat may carry one.
ALTER TABLE "vendor_users" ADD CONSTRAINT "vendor_users_maxOpenSubmissions_check" CHECK ("maxOpenSubmissions" IS NULL OR ("maxOpenSubmissions" > 0 AND NOT "isMain"));
