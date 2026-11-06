-- CreateEnum
CREATE TYPE "VendorAgreementEventKind" AS ENUM ('CREATED', 'VOIDED');

-- AlterTable
ALTER TABLE "vendor_payouts" ADD COLUMN     "agreementId" TEXT;

-- CreateTable
CREATE TABLE "vendor_commercial_agreements" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "payoutKind" "VendorPayoutKind" NOT NULL,
    "payoutBasisPoints" INTEGER,
    "payoutFlatPaise" INTEGER,
    "payoutDays" INTEGER NOT NULL,
    "replacementDays" INTEGER,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_commercial_agreements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_agreement_events" (
    "id" TEXT NOT NULL,
    "agreementId" TEXT NOT NULL,
    "kind" "VendorAgreementEventKind" NOT NULL,
    "byId" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_agreement_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_commercial_agreements_createdById_idx" ON "vendor_commercial_agreements"("createdById");

-- CreateIndex
CREATE INDEX "vendor_commercial_agreements_voidedById_idx" ON "vendor_commercial_agreements"("voidedById");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_commercial_agreements_vendorId_version_key" ON "vendor_commercial_agreements"("vendorId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_commercial_agreements_vendorId_effectiveFrom_key" ON "vendor_commercial_agreements"("vendorId", "effectiveFrom") WHERE ("voidedAt" IS NULL);

-- CreateIndex
CREATE INDEX "vendor_agreement_events_agreementId_createdAt_idx" ON "vendor_agreement_events"("agreementId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_agreement_events_byId_idx" ON "vendor_agreement_events"("byId");

-- CreateIndex
CREATE INDEX "vendor_agreement_events_createdAt_idx" ON "vendor_agreement_events"("createdAt");

-- CreateIndex
CREATE INDEX "vendor_payouts_agreementId_idx" ON "vendor_payouts"("agreementId");

-- AddForeignKey
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "vendor_commercial_agreements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_commercial_agreements" ADD CONSTRAINT "vendor_commercial_agreements_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_commercial_agreements" ADD CONSTRAINT "vendor_commercial_agreements_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_commercial_agreements" ADD CONSTRAINT "vendor_commercial_agreements_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_agreement_events" ADD CONSTRAINT "vendor_agreement_events_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "vendor_commercial_agreements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_agreement_events" ADD CONSTRAINT "vendor_agreement_events_byId_fkey" FOREIGN KEY ("byId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
