-- AlterTable
ALTER TABLE "vendor_identities" ADD COLUMN     "bankAccountBlind" TEXT,
ADD COLUMN     "companyPanBlind" TEXT,
ADD COLUMN     "panBlind" TEXT;

-- CreateIndex
CREATE INDEX "vendor_identities_panBlind_idx" ON "vendor_identities"("panBlind");

-- CreateIndex
CREATE INDEX "vendor_identities_companyPanBlind_idx" ON "vendor_identities"("companyPanBlind");

-- CreateIndex
CREATE INDEX "vendor_identities_bankAccountBlind_idx" ON "vendor_identities"("bankAccountBlind");
