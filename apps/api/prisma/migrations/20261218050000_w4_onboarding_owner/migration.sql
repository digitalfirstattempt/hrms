-- AlterTable
ALTER TABLE "agencies" ADD COLUMN     "onboardingOwnerId" TEXT;

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "onboardingOwnerId" TEXT;

-- CreateIndex
CREATE INDEX "clients_onboardingOwnerId_idx" ON "clients"("onboardingOwnerId");

-- AddForeignKey
ALTER TABLE "agencies" ADD CONSTRAINT "agencies_onboardingOwnerId_fkey" FOREIGN KEY ("onboardingOwnerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_onboardingOwnerId_fkey" FOREIGN KEY ("onboardingOwnerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
