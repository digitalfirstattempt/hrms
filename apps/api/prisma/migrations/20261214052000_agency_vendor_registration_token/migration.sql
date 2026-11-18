-- AlterTable
ALTER TABLE "agencies" ADD COLUMN     "vendorRegistrationToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "agencies_vendorRegistrationToken_key" ON "agencies"("vendorRegistrationToken");
