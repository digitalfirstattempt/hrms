-- CreateEnum
CREATE TYPE "ClientFeeCtcBasis" AS ENUM ('MONTHLY_CTC', 'TAKE_HOME');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ClientContactFunction" ADD VALUE 'HR_HEAD';
ALTER TYPE "ClientContactFunction" ADD VALUE 'SPOKE_HR';

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "feeCtcBasis" "ClientFeeCtcBasis",
ADD COLUMN     "sourcingFeePaise" INTEGER;

-- One-time sourcing fee is never negative (T-1642).
ALTER TABLE "clients" ADD CONSTRAINT "clients_sourcingFeePaise_check" CHECK ("sourcingFeePaise" IS NULL OR "sourcingFeePaise" >= 0);
