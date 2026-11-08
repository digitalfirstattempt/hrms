-- Minimum billing becomes effective-dated (T-1151, D-1106): many rows per client, each from a month.
-- Existing rows keep the 1970-01-01 date, so they apply to every month exactly as before.

-- DropIndex
DROP INDEX "client_billing_minimums_clientId_key";

-- AlterTable
ALTER TABLE "client_billing_minimums" ADD COLUMN     "effectiveFrom" DATE NOT NULL DEFAULT '1970-01-01';

-- CreateIndex
CREATE UNIQUE INDEX "client_billing_minimums_clientId_effectiveFrom_key" ON "client_billing_minimums"("clientId", "effectiveFrom");
