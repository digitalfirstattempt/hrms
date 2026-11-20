-- AlterTable
ALTER TABLE "vendor_onboarding_drafts" ADD COLUMN     "publicPageAgencyId" TEXT;

-- CreateIndex
CREATE INDEX "vendor_onboarding_drafts_publicPageAgencyId_idx" ON "vendor_onboarding_drafts"("publicPageAgencyId");

-- AddForeignKey
ALTER TABLE "vendor_onboarding_drafts" ADD CONSTRAINT "vendor_onboarding_drafts_publicPageAgencyId_fkey" FOREIGN KEY ("publicPageAgencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
