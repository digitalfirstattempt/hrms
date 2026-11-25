-- T-2340 (D-22340): a vendor types its own identity, tax and bank numbers (registration form and portal).
-- The writer and the log actor may now be the vendor's main login; exactly one is set on every row. Existing rows
-- all have a staff actor, so the CHECKs hold for them.

-- AlterEnum
ALTER TYPE "VendorIdentityEventKind" ADD VALUE 'REGISTERED';

-- AlterTable
ALTER TABLE "vendor_identities" ADD COLUMN     "updatedByVendorUserId" TEXT,
ALTER COLUMN "updatedById" DROP NOT NULL;

-- AlterTable
ALTER TABLE "vendor_identity_events" ADD COLUMN     "vendorUserId" TEXT,
ALTER COLUMN "actorId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "vendor_identities_updatedByVendorUserId_idx" ON "vendor_identities"("updatedByVendorUserId");

-- CreateIndex
CREATE INDEX "vendor_identity_events_vendorUserId_idx" ON "vendor_identity_events"("vendorUserId");

-- AddForeignKey
ALTER TABLE "vendor_identities" ADD CONSTRAINT "vendor_identities_updatedByVendorUserId_fkey" FOREIGN KEY ("updatedByVendorUserId") REFERENCES "vendor_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_identity_events" ADD CONSTRAINT "vendor_identity_events_vendorUserId_fkey" FOREIGN KEY ("vendorUserId") REFERENCES "vendor_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Exactly one writer and exactly one actor
ALTER TABLE "vendor_identities" ADD CONSTRAINT "vendor_identities_one_updater" CHECK (("updatedById" IS NULL) <> ("updatedByVendorUserId" IS NULL));
ALTER TABLE "vendor_identity_events" ADD CONSTRAINT "vendor_identity_events_one_actor" CHECK (("actorId" IS NULL) <> ("vendorUserId" IS NULL));
