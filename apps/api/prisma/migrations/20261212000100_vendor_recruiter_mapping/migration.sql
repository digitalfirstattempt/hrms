-- CreateEnum
CREATE TYPE "RejectionVendorStatus" AS ENUM ('REJECTED', 'NOT_INTERESTED', 'DROPPED');

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "vendorRecruiterId" TEXT;

-- AlterTable
ALTER TABLE "rejection_reasons" ADD COLUMN     "vendorStatus" "RejectionVendorStatus" NOT NULL DEFAULT 'REJECTED';

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "recruiterId" TEXT;

-- CreateTable
CREATE TABLE "vendor_recruiter_changes" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "fromRecruiterId" TEXT,
    "toRecruiterId" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_recruiter_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_recruiter_changes_vendorId_createdAt_idx" ON "vendor_recruiter_changes"("vendorId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_recruiter_changes_fromRecruiterId_idx" ON "vendor_recruiter_changes"("fromRecruiterId");

-- CreateIndex
CREATE INDEX "vendor_recruiter_changes_toRecruiterId_idx" ON "vendor_recruiter_changes"("toRecruiterId");

-- CreateIndex
CREATE INDEX "vendor_recruiter_changes_changedById_idx" ON "vendor_recruiter_changes"("changedById");

-- CreateIndex
CREATE INDEX "candidates_vendorRecruiterId_idx" ON "candidates"("vendorRecruiterId");

-- CreateIndex
CREATE INDEX "vendors_recruiterId_idx" ON "vendors"("recruiterId");

-- AddForeignKey
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_vendorRecruiterId_fkey" FOREIGN KEY ("vendorRecruiterId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_recruiterId_fkey" FOREIGN KEY ("recruiterId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_recruiter_changes" ADD CONSTRAINT "vendor_recruiter_changes_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_recruiter_changes" ADD CONSTRAINT "vendor_recruiter_changes_fromRecruiterId_fkey" FOREIGN KEY ("fromRecruiterId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_recruiter_changes" ADD CONSTRAINT "vendor_recruiter_changes_toRecruiterId_fkey" FOREIGN KEY ("toRecruiterId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_recruiter_changes" ADD CONSTRAINT "vendor_recruiter_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
