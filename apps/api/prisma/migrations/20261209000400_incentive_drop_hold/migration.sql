-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "IncentiveEventKind" ADD VALUE 'HELD';
ALTER TYPE "IncentiveEventKind" ADD VALUE 'RELEASED';

-- AlterTable
ALTER TABLE "incentives" ADD COLUMN     "heldAt" TIMESTAMP(3),
ADD COLUMN     "holdReason" TEXT;

-- Both hold columns are set together, or neither (T-1748).
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_hold_together" CHECK (("heldAt" IS NULL) = ("holdReason" IS NULL));
