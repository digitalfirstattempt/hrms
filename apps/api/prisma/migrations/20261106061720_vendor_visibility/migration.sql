-- CreateEnum
CREATE TYPE "VendorVisibilityMode" AS ENUM ('FORCE_VISIBLE', 'HOLD');

-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "publishedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "vendor_visibility_overrides" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "vendorId" TEXT,
    "mode" "VendorVisibilityMode" NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_visibility_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_visibility_changes" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "vendorId" TEXT,
    "fromMode" "VendorVisibilityMode",
    "toMode" "VendorVisibilityMode",
    "reason" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_visibility_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_visibility_overrides_vendorId_idx" ON "vendor_visibility_overrides"("vendorId");

-- CreateIndex
CREATE INDEX "vendor_visibility_overrides_createdById_idx" ON "vendor_visibility_overrides"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_visibility_overrides_requirementId_vendorId_key" ON "vendor_visibility_overrides"("requirementId", "vendorId") WHERE ("vendorId" IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_visibility_overrides_requirementId_key" ON "vendor_visibility_overrides"("requirementId") WHERE ("vendorId" IS NULL);

-- CreateIndex
CREATE INDEX "vendor_visibility_changes_requirementId_createdAt_idx" ON "vendor_visibility_changes"("requirementId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_visibility_changes_vendorId_idx" ON "vendor_visibility_changes"("vendorId");

-- CreateIndex
CREATE INDEX "vendor_visibility_changes_changedById_idx" ON "vendor_visibility_changes"("changedById");

-- CreateIndex
CREATE INDEX "vendor_visibility_changes_createdAt_idx" ON "vendor_visibility_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "vendor_visibility_overrides" ADD CONSTRAINT "vendor_visibility_overrides_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_visibility_overrides" ADD CONSTRAINT "vendor_visibility_overrides_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_visibility_overrides" ADD CONSTRAINT "vendor_visibility_overrides_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_visibility_changes" ADD CONSTRAINT "vendor_visibility_changes_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_visibility_changes" ADD CONSTRAINT "vendor_visibility_changes_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_visibility_changes" ADD CONSTRAINT "vendor_visibility_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
