-- T-2067, D-2290: a self-registered vendor starts Not submitted until it presses Submit for approval in the portal.
-- No existing row changes: vendors already in review, approved or rejected keep their status.

-- AlterEnum
ALTER TYPE "VendorVerificationStatus" ADD VALUE 'NOT_SUBMITTED';

-- AlterTable
ALTER TABLE "vendor_verification_events" ALTER COLUMN "actorId" DROP NOT NULL;

-- Null actor = the vendor itself (its Submit for approval).
