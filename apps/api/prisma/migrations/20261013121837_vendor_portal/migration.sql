-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "vendorConsentAt" TIMESTAMP(3),
ADD COLUMN     "vendorRemark" TEXT;

-- CreateTable
CREATE TABLE "vendor_users" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_users_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_users_vendorId_key" ON "vendor_users"("vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_users_email_key" ON "vendor_users"("email");

-- CreateIndex
CREATE INDEX "vendor_users_createdById_idx" ON "vendor_users"("createdById");

-- AddForeignKey
ALTER TABLE "vendor_users" ADD CONSTRAINT "vendor_users_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_users" ADD CONSTRAINT "vendor_users_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Vendor portal rules the API also checks (T-701, D-039): the portal login email is lower-case
-- (D-009), a candidate a vendor submitted carries the time its consent was given, and the staff
-- remark for the vendor exists only on a vendor's candidate. Only the portal sets vendorId, so no
-- existing row can break the two candidate checks.
ALTER TABLE "vendor_users" ADD CONSTRAINT "vendor_users_email_lowercase" CHECK ("email" = lower("email"));
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_vendor_consent" CHECK (("vendorId" IS NULL) = ("vendorConsentAt" IS NULL));
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_vendor_remark" CHECK ("vendorRemark" IS NULL OR "vendorId" IS NOT NULL);
