-- T-2344 (D-22344): a client's billing cycle and replacement conditions. Both nullable, so existing rows are untouched.

-- CreateEnum
CREATE TYPE "ClientBillingCycle" AS ENUM ('MONTHLY', 'ON_JOINING', 'MILESTONE', 'QUARTERLY');

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "billingCycle" "ClientBillingCycle",
ADD COLUMN     "replacementConditions" VARCHAR(2000);
