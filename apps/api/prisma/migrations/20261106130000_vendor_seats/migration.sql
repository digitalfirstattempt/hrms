-- Vendor sub-recruiter seats (T-886, D-369): a vendor may have many logins. The existing login of
-- each vendor becomes its main login; a seat is made by a main login and sees only what it submitted.

-- DropIndex
DROP INDEX "vendor_users_vendorId_key";

-- AlterTable
ALTER TABLE "vendor_users" ADD COLUMN     "createdByVendorUserId" TEXT,
ADD COLUMN     "disabledAt" TIMESTAMP(3),
ADD COLUMN     "isMain" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "name" TEXT,
ALTER COLUMN "createdById" DROP NOT NULL;

-- Every login that exists today is its vendor's one main login.
UPDATE "vendor_users" SET "isMain" = true;

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "submittedByVendorUserId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "vendor_users_vendorId_key" ON "vendor_users"("vendorId") WHERE ("isMain");

-- CreateIndex
CREATE INDEX "vendor_users_vendorId_idx" ON "vendor_users"("vendorId");

-- CreateIndex
CREATE INDEX "vendor_users_createdByVendorUserId_idx" ON "vendor_users"("createdByVendorUserId");

-- CreateIndex
CREATE INDEX "candidates_submittedByVendorUserId_idx" ON "candidates"("submittedByVendorUserId");

-- AddForeignKey
ALTER TABLE "vendor_users" ADD CONSTRAINT "vendor_users_createdByVendorUserId_fkey" FOREIGN KEY ("createdByVendorUserId") REFERENCES "vendor_users"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_submittedByVendorUserId_fkey" FOREIGN KEY ("submittedByVendorUserId") REFERENCES "vendor_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A main login is made by staff, a seat by a main login, and only a seat is named (the API also checks).
ALTER TABLE "vendor_users" ADD CONSTRAINT "vendor_users_creator" CHECK (
  ("isMain" AND "createdById" IS NOT NULL AND "createdByVendorUserId" IS NULL)
  OR (NOT "isMain" AND "createdByVendorUserId" IS NOT NULL AND "createdById" IS NULL AND "name" IS NOT NULL)
);
