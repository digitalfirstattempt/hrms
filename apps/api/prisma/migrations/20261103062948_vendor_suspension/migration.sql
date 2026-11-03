-- AlterEnum
ALTER TYPE "VendorStatus" ADD VALUE 'SUSPENDED';

-- CreateTable
CREATE TABLE "vendor_status_changes" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "fromStatus" "VendorStatus" NOT NULL,
    "toStatus" "VendorStatus" NOT NULL,
    "changedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_status_changes_vendorId_createdAt_idx" ON "vendor_status_changes"("vendorId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_status_changes_changedById_idx" ON "vendor_status_changes"("changedById");

-- AddForeignKey
ALTER TABLE "vendor_status_changes" ADD CONSTRAINT "vendor_status_changes_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_status_changes" ADD CONSTRAINT "vendor_status_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
