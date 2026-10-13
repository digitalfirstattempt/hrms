-- CreateEnum
CREATE TYPE "VendorStatus" AS ENUM ('ACTIVE', 'ON_HOLD', 'INACTIVE');

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "vendorId" TEXT;

-- CreateTable
CREATE TABLE "vendors" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "contactPhone" TEXT NOT NULL,
    "contactEmail" TEXT,
    "gstin" TEXT,
    "payoutTerms" TEXT,
    "status" "VendorStatus" NOT NULL DEFAULT 'ACTIVE',
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendors_code_key" ON "vendors"("code");

-- CreateIndex
CREATE INDEX "vendors_ownerId_idx" ON "vendors"("ownerId");

-- CreateIndex
CREATE INDEX "vendors_createdById_idx" ON "vendors"("createdById");

-- CreateIndex
CREATE INDEX "vendors_status_idx" ON "vendors"("status");

-- CreateIndex
CREATE INDEX "vendors_createdAt_idx" ON "vendors"("createdAt");

-- CreateIndex
CREATE INDEX "candidates_vendorId_idx" ON "candidates"("vendorId");

-- AddForeignKey
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Vendor rules the API also checks (T-307, D-038): the contact phone in its stored 10-digit form
-- (D-025) and the contact email lower-case (D-009).
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_contact_phone_mobile" CHECK ("contactPhone" ~ '^[6-9][0-9]{9}$');
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_contact_email_lowercase" CHECK ("contactEmail" = lower("contactEmail"));
