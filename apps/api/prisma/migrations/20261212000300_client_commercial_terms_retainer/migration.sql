-- AlterTable
ALTER TABLE "client_agreements" ADD COLUMN     "commercialModel" "ClientCommercialModel",
ADD COLUMN     "feeBase" "StaffingFeeBase",
ADD COLUMN     "feeBasisPoints" INTEGER,
ADD COLUMN     "feePaise" INTEGER,
ADD COLUMN     "minFeePaise" INTEGER,
ADD COLUMN     "serviceType" "ClientServiceType";

-- AlterTable
ALTER TABLE "client_billing_minimum_changes" ADD COLUMN     "fromRetainerPaise" INTEGER,
ADD COLUMN     "toRetainerPaise" INTEGER;

-- AlterTable
ALTER TABLE "client_billing_minimums" ADD COLUMN     "retainerPaise" INTEGER;

-- CreateTable
CREATE TABLE "client_commercial_edits" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "fromValue" TEXT,
    "toValue" TEXT,
    "reason" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_commercial_edits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_commercial_edits_clientId_createdAt_idx" ON "client_commercial_edits"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "client_commercial_edits_changedById_idx" ON "client_commercial_edits"("changedById");

-- AddForeignKey
ALTER TABLE "client_commercial_edits" ADD CONSTRAINT "client_commercial_edits_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_commercial_edits" ADD CONSTRAINT "client_commercial_edits_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Retainer offsets the minimum monthly charge, so it needs one (T-1907).
ALTER TABLE "client_billing_minimums" ADD CONSTRAINT "client_billing_minimums_retainer_check"
  CHECK ("retainerPaise" IS NULL OR ("retainerPaise" BETWEEN 1 AND 2000000000 AND "minMonthlyPaise" IS NOT NULL));

-- An agreement prices one service, never BOTH, with a model one amount or rate describes (T-1913).
ALTER TABLE "client_agreements" ADD CONSTRAINT "client_agreements_terms_check"
  CHECK (
    "serviceType" IS DISTINCT FROM 'BOTH'
    AND "commercialModel" IS DISTINCT FROM 'SLAB'
    AND "commercialModel" IS DISTINCT FROM 'MILESTONE'
    AND ("commercialModel" IS NULL OR "serviceType" IS NOT NULL)
  );
