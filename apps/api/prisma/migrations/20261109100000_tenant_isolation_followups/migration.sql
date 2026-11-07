-- DropIndex
DROP INDEX "candidates_email_key";

-- DropIndex
DROP INDEX "candidates_phone_key";

-- DropIndex
DROP INDEX "shifts_name_key";

-- DropIndex
DROP INDEX "tax_regime_configs_regime_key";

-- AlterTable
ALTER TABLE "shifts" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- AlterTable
ALTER TABLE "tax_regime_configs" ADD COLUMN     "agencyId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- CreateIndex
CREATE UNIQUE INDEX "candidates_agencyId_phone_key" ON "candidates"("agencyId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "candidates_agencyId_email_key" ON "candidates"("agencyId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "shifts_agencyId_name_key" ON "shifts"("agencyId", "name") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "tax_regime_configs_agencyId_regime_key" ON "tax_regime_configs"("agencyId", "regime");

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_regime_configs" ADD CONSTRAINT "tax_regime_configs_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

