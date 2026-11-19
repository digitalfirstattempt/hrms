-- AlterTable
ALTER TABLE "vendor_onboarding_drafts" ADD COLUMN     "registrationLinkId" TEXT;

-- CreateIndex
CREATE INDEX "vendor_onboarding_drafts_registrationLinkId_idx" ON "vendor_onboarding_drafts"("registrationLinkId");

-- AddForeignKey
ALTER TABLE "vendor_onboarding_drafts" ADD CONSTRAINT "vendor_onboarding_drafts_registrationLinkId_fkey" FOREIGN KEY ("registrationLinkId") REFERENCES "vendor_registration_links"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
